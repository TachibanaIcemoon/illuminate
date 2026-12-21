import { useWorkspaceShelf } from "../components/EdgePanels";
import { useEffect, useMemo, useRef, useState } from "react";
import { DOCUMENTS_CHANGED_EVENT } from "../workbench/persistence";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { useLiveAnalysis } from "../research/liveAnalysis";
import { Icon } from "../components/Icon";
import { downloadPlotText, safeExportStem } from "../molecule/plotExports";
import { readScientificFile } from "./parsers";
import {
  analyzeTable,
  diagnostics,
  heatmap,
  histogram,
  optionalBound,
  tableCSV,
} from "./math";
import {
  makeID,
  messageOf,
  numberLabel,
  type NumericPlot,
  type NumericTable,
  type ScientificWorkspaceProps,
  type SourceRecord,
} from "./types";
import { useWorkspaceRecords } from "./useWorkspaceRecords";
import {
  SourceActions,
  TablePreview,
  WorkspaceLibrary,
} from "./WorkspaceParts";
import { HeatmapPlot, PlotExportButtons, WorkbenchPlot } from "./WorkbenchPlot";
import { WorkspaceAssistant } from "./WorkspaceAssistant";
import { ScientificTools } from "./ScientificTools";
import { WorkspaceInspector, type InspectorPanel } from "./WorkspaceInspector";
import "./workspace.css";

import { defaultAnalysis, type AnalysisSettings } from "./analysisSettings";
import {
  ANALYSIS_TOOL_SPECIFICATION,
  prepareAnalysisTool,
} from "./analysisTools";
import type { WorkspaceToolCall } from "./workspaceTools";
export { defaultAnalysis, type AnalysisSettings } from "./analysisSettings";
interface DataRecord extends SourceRecord {
  tables: NumericTable[];
  settings?: AnalysisSettings;
}
export function ScientificDataWorkspace(props: ScientificWorkspaceProps) {
  return (
    <ScientificWorkspaceContent
      key={props.projectID || "default-workspace"}
      {...props}
    />
  );
}
function ScientificWorkspaceContent({
  projectID,
  className = "",
  ai,
}: ScientificWorkspaceProps) {
  const library = useWorkspaceRecords<DataRecord>("analysis", projectID),
    selected = library.selected;
  const shelf=useWorkspaceShelf("data");
  const [toolsOpen, setToolsOpen] = useState(false);
  useWorkspaceResearchSource("data", selected?.id, selected?.title, "analysis");
  const inputRef = useRef<HTMLInputElement>(null),
    chartRef = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<InspectorPanel>("assistant");
  const [search, setSearch] = useState(""),
    [importing, setImporting] = useState(false),
    [status, setStatus] = useState("");
  const [drafts, setDrafts] = useState<Record<string, AnalysisSettings>>({});
  useEffect(()=>{
    const receive=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if (!d?.batch || d.namespace!=="analysis" || d.projectID!==library.project) return;
      setDrafts(current=>{
        if (!current[d.id]) return current;
        const next={...current}; delete next[d.id];
        return next;
      });
      if (d.id===library.selectedID) setStatus("已按对话更新图表。");
    };
    window.addEventListener(DOCUMENTS_CHANGED_EVENT,receive);
    return ()=>window.removeEventListener(DOCUMENTS_CHANGED_EVENT,receive);
  },[library.project,library.selectedID]);
  const [dragging, setDragging] = useState(false),
    [paste, setPaste] = useState(false),
    [pasted, setPasted] = useState("");
  const settings = selected
    ? (drafts[selected.id] ??
      selected.settings ??
      defaultAnalysis(selected.tables[0]))
    : defaultAnalysis();
  const table = selected?.tables[settings.tableIndex] ?? selected?.tables[0];
  const update = (patch: Partial<AnalysisSettings>) => {
    if (selected)
      setDrafts((current) => ({
        ...current,
        [selected.id]: { ...settings, ...patch },
      }));
  };
  const saveSettings = async () => {
    if (!selected) return;
    await library.patch(selected.id, (record) => ({
      ...record,
      settings,
      updatedAt: new Date().toISOString(),
    }));
    setStatus("分析设置已保存。");
  };
  const liveSelection = useRef(selected?.id);
  liveSelection.current = selected?.id;
  const liveRecords = useRef(library.records);
  liveRecords.current = library.records;
  const executeTool = async (
    call: WorkspaceToolCall,
    signal: AbortSignal,
  ): Promise<string> => {
    if (!selected || signal.aborted) throw new Error("请先选择当前数据文件。");
    const target = selected.id;
    const prepared = prepareAnalysisTool(selected.tables, settings, call);
    if (signal.aborted || liveSelection.current !== target)
      throw new DOMException("来源已切换", "AbortError");
    if (prepared.settings) {
      const record = liveRecords.current.find((item) => item.id === target);
      if (!record) throw new Error("数据副本已移除。");
      await library.patch(target, (latest) => ({
        ...latest,
        settings: prepared.settings,
        updatedAt: new Date().toISOString(),
      }));
      if (liveSelection.current === target) {
        setDrafts((current) => ({ ...current, [target]: prepared.settings! }));
        setStatus("对话工具已实际计算、更新图表并保存参数。");
      }
      if (signal.aborted || liveSelection.current !== target)
        throw new DOMException("操作已停止", "AbortError");
    }
    return (
      prepared.text + (prepared.settings ? "\n设置已保存，工作区已更新。" : "")
    );
  };
  useLiveAnalysis(library.project,"analysis",selected?.id,{
    subject:table?.id??"",state:JSON.stringify(settings),execute:executeTool,
  });
  const importFiles = async (files: File[]) => {
    if (!files.length || importing || library.loading) return;
    setImporting(true);
    library.setError("");
    setStatus("正在读取文件内容…");
    const failures: string[] = [];
    let imported = 0;
    for (const file of files) {
      try {
        const tables = await readScientificFile(file, file.name),
          record: DataRecord = {
            id: makeID(),
            title: file.name,
            updatedAt: new Date().toISOString(),
            sourceName: file.name,
            source: file.slice(0, file.size, file.type),
            tables,
            settings: defaultAnalysis(tables[0]),
          };
        await library.save(record);
        library.select(record.id);
        imported++;
      } catch (error) {
        failures.push(`${file.name}：${messageOf(error)}`);
      }
    }
    setImporting(false);
    setStatus(`已导入${imported}个文件。`);
    library.setError(failures.join("\n"));
  };
  const calculation = useMemo(() => {
    if (!table) return {};
    try {
      if (settings.mode === "heatmap")
        return { map: heatmap(table, settings.heatmap) };
      if (settings.mode === "distribution")
        return {
          distribution: histogram(
            table,
            settings.histColumn,
            settings.bins,
            settings.density,
          ),
        };
      if (settings.mode === "diagnostics")
        return {
          diagnostic: diagnostics(table, settings.ys, settings.diagnosticMode),
        };
      return {
        analysis: analyzeTable(
          table,
          settings.x,
          settings.ys,
          optionalBound(settings.lower),
          optionalBound(settings.upper),
        ),
      };
    } catch (error) {
      return { issue: messageOf(error) };
    }
  }, [table, settings]);
  const plot = useMemo<NumericPlot | undefined>(() => {
    if (!table) return undefined;
    if (calculation.distribution)
      return {
        title: `${table.title} · 分布`,
        xLabel: calculation.distribution.column,
        yLabel: settings.density ? "概率密度" : "频数",
        kind: "bar",
        series: [
          {
            name: calculation.distribution.column,
            points: calculation.distribution.bins.map((bin) => ({
              x: (bin.lower + bin.upper) / 2,
              y: bin.value,
            })),
          },
        ],
      };
    if (!calculation.analysis) return undefined;
    return {
      title: table.title,
      xLabel: settings.x === -1 ? "行号" : table.columns[settings.x],
      yLabel: calculation.analysis.columns
        .map((column) => column.name)
        .join(" / "),
      kind: settings.kind,
      series: calculation.analysis.columns.flatMap((column) => {
        const series = [
          {
            name: column.name,
            points: column.points,
            kind: settings.kind,
            dashed: false,
          },
        ];
        if (
          settings.fit &&
          column.slope !== undefined &&
          column.intercept !== undefined
        ) {
          let low = Infinity,
            high = -Infinity;
          for (const point of column.points) {
            low = Math.min(low, point.x);
            high = Math.max(high, point.x);
          }
          series.push({
            name: `${column.name} · OLS`,
            points: [
              { x: low, y: column.slope * low + column.intercept },
              { x: high, y: column.slope * high + column.intercept },
            ],
            kind: "line",
            dashed: true,
          });
        }
        return series;
      }),
    };
  }, [table, calculation, settings]);
  const summary =
    calculation.analysis?.summary ??
    calculation.diagnostic ??
    (calculation.distribution
      ? `${calculation.distribution.column}：完整列n=${calculation.distribution.count}，缺失${calculation.distribution.missing}；${calculation.distribution.bins.length}个等宽箱，末箱含最大值。`
      : calculation.map
        ? `${calculation.map.valueLabel}二维热图：${settings.heatmap.binsX}×${settings.heatmap.binsY}；${calculation.map.usedRows}行参与，缺失${calculation.map.missingRows}，范围外${calculation.map.outsideRows}。${settings.heatmap.aggregation === "mean" ? "同格真实Z均值，空白格没有测量值。" : "概率是每格计数/有效样本数，不是自由能。"}`
        : (calculation.issue ?? ""));
  const context = table
    ? `绑定文件：${selected?.sourceName}\n数据表：${table.title}\n格式：${table.format}\n列：${table.columns.join(" | ")}\n行数：${table.rows.length}\n设置：${JSON.stringify(settings)}\n实际计算：\n${summary}\n文件说明：${table.notes.join("\n")}\n前20行（非完整数据）：\n${table.rows
        .slice(0, 20)
        .map((row) => row.map((value) => value ?? "缺失").join(","))
        .join("\n")}`
    : "";
  const csv =
    calculation.analysis?.csv ??
    calculation.distribution?.csv ??
    calculation.map?.csv ??
    (table ? tableCSV(table) : "");
  const [sendingSeries,setSendingSeries]=useState(false);
  async function openCalculator(y:number) {
    if(!selected||!table||sendingSeries)return;
    setSendingSeries(true);library.setError("");
    try{
      const [{selectedPairs,overlay},{blank,calculatorNamespace,renamed},{storePage}]=await Promise.all([
        import("../calculator/observations"),import("../calculator/document"),import("../calculator/session"),
      ]);
      if(liveSelection.current!==selected.id)throw Error("数据表已切换，请重新选择范围。");
      const data=selectedPairs(selected,table,settings.x,y,optionalBound(settings.lower),optionalBound(settings.upper));
      const sheet=overlay(blank(library.project),data);
      const page=await storePage(renamed({...sheet,fit:settings.fit},table.columns[y]+" · "+selected.title));
      if(liveSelection.current===selected.id)window.dispatchEvent(new CustomEvent("illuminate:open-workspace-document",{
        detail:{namespace:calculatorNamespace,id:page.current.id,projectID:library.project},
      }));
    }catch(e){library.setError(messageOf(e))}
    finally{setSendingSeries(false)}
  }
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
      <header className="numeric-toolbar">
        <strong className="numeric-title" title={selected?.title}>
          {selected?.title ?? "数据分析"}
        </strong>
        <button
          type="button"
          disabled={importing || library.loading}
          onClick={() => inputRef.current?.click()}
        >
          <Icon name="import" size={15} /> 导入
        </button>
        <button
          type="button"
          data-active={paste}
          onClick={() => setPaste((value) => !value)}
        >
          粘贴数据
        </button>
        <button type="button" aria-expanded={toolsOpen} onClick={() => setToolsOpen((open) => !open)}>
          {toolsOpen ? "收起工具" : "分析工具"}
        </button>
        {selected && (
          <SourceActions
            record={selected}
            namespace="analysis"
            projectID={library.project}
            summary={context}
            onBeforeResearch={() =>
              library.patch(selected.id, (record) => ({
                ...record,
                settings,
                updatedAt: new Date().toISOString(),
              }))
            }
            onRename={(title) =>
              void library
                .patch(selected.id, (record) => ({
                  ...record,
                  title,
                  updatedAt: new Date().toISOString(),
                }))
                .catch(() => {})
            }
          />
        )}
      </header>
      {library.error && (
        <p className="numeric-error numeric-workspace-alert" role="alert">
          {library.error}
        </p>
      )}
      <div className="numeric-layout" data-library={!shelf.floating && library.records.length > 0} data-tools={toolsOpen}>
        {shelf.render(<WorkspaceLibrary
          title="数据文件"
          records={library.records}
          selectedID={library.selectedID}
          onSelect={id=>{library.select(id);shelf.dismiss?.();}}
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
        />)}
        <main className="numeric-main">
          {paste && (
            <div className="numeric-paste">
              <label>
                粘贴CSV、JSON或空白分隔数值
                <textarea
                  aria-label="粘贴数值数据"
                  style={{ width: "100%" }}
                  rows={6}
                  value={pasted}
                  onChange={(event) => setPasted(event.currentTarget.value)}
                />
              </label>
              <button
                type="button"
                disabled={!pasted.trim() || importing}
                onClick={() => {
                  void importFiles([
                    new File(
                      [pasted],
                      /^\s*[\[{]/.test(pasted)
                        ? "粘贴数据.json"
                        : "粘贴数据.txt",
                      { type: "text/plain" },
                    ),
                  ]);
                  setPaste(false);
                }}
              >
                导入粘贴内容
              </button>
            </div>
          )}
          {!table ? (
            <div className="numeric-empty">
              <Icon name="document" size={38} />
              <h2>导入需要分析的数据</h2>
              <p>拖入数据表或数值文件，也可以直接粘贴数据。</p>
              <button
                type="button"
                disabled={importing || library.loading}
                onClick={() => inputRef.current?.click()}
              >
                选择文件
              </button>
              <details className="focus-details">
                <summary>支持的文件格式</summary>
                <p>支持 CSV、TSV、JSON、JSONL、XLSX、ODS、PLUMED、GROMACS XVG、LAMMPS、VASP、Gaussian 和数值谱图。大型文本表格分段读取，工作簿公式读取已缓存的值。</p>
              </details>
            </div>
          ) : (
            <>
              <nav className="numeric-tabs" aria-label="数据分析工具">
                {(
                  [
                    ["curve", "曲线与统计"],
                    ["distribution", "分布"],
                    ["heatmap", "二维热图"],
                    ["diagnostics", "诊断"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    type="button"
                    key={mode}
                    data-active={settings.mode === mode}
                    onClick={() => {
                      update({ mode });
                      setPanel("parameters");
                    }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <div className="numeric-content" ref={chartRef}>
                {calculation.issue && (
                  <p className="numeric-error" role="alert">
                    {calculation.issue}
                  </p>
                )}
                {plot && (
                  <WorkbenchPlot
                    plot={plot}
                    onSelect={
                      settings.mode === "curve"
                        ? (range) =>
                            update({
                              lower: String(range[0]),
                              upper: String(range[1]),
                            })
                        : undefined
                    }
                  />
                )}
                {calculation.map && (
                  <HeatmapPlot
                    result={calculation.map}
                    palette={settings.palette}
                    reverse={settings.reversePalette}
                    customColors={settings.customColors}
                  />
                )}
                {(plot || calculation.map) && (
                  <PlotExportButtons
                    container={chartRef}
                    plot={plot}
                    csv={csv}
                    summary={summary + "\n" + table.notes.join("\n")}
                    onError={library.setError}
                  />
                )}
                {calculation.analysis && (
                  <div className="numeric-to-calculator">
                    {settings.ys.map(y=><button type="button" key={y} disabled={sendingSeries||settings.x===y}
                      title="将当前 X、Y 选区作为独立副本带入计算器，可继续叠加公式"
                      onClick={()=>void openCalculator(y)}>
                      <Icon name="calculator" size={15}/>在计算器中叠加{settings.ys.length>1?" · "+table.columns[y]:""}
                    </button>)}
                  </div>
                )}
                {calculation.analysis && (
                  <div className="numeric-table-wrap">
                    <table className="numeric-table">
                      <thead>
                        <tr>
                          {[
                            "列",
                            "n",
                            "均值",
                            "样本标准差",
                            "最小值",
                            "最大值",
                            "OLS斜率",
                            "截距",
                            "R²",
                          ].map((label) => (
                            <th key={label}>{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {calculation.analysis.columns.map((column) => (
                          <tr key={column.column}>
                            <td>{column.name}</td>
                            {[
                              column.count,
                              column.mean,
                              column.standardDeviation,
                              column.minimum,
                              column.maximum,
                              column.slope,
                              column.intercept,
                              column.rSquared,
                            ].map((value, i) => (
                              <td key={i}>{numberLabel(value)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {calculation.diagnostic ? (
                  <>
                    <pre className="numeric-report">{summary}</pre>
                    <button
                      type="button"
                      onClick={() =>
                        downloadPlotText(
                          summary,
                          `${safeExportStem(table.title)}-诊断.txt`,
                          "text/plain;charset=utf-8",
                        )
                      }
                    >
                      导出诊断
                    </button>
                  </>
                ) : (
                  <p className="numeric-note">
                    {settings.mode === "curve"
                      ? "OLS按选区内配对数值计算，样本标准差使用n−1；R²不代表因果或独立性。缺失值与X回跳处断线。"
                      : summary}
                  </p>
                )}
                <TablePreview table={table} />
                {table.notes.length > 0 && (
                  <details>
                    <summary>导入说明</summary>
                    {table.notes.map((note, i) => (
                      <p className="numeric-note" key={i}>
                        {note}
                      </p>
                    ))}
                  </details>
                )}
              </div>
            </>
          )}
        </main>
        <WorkspaceInspector
          panel={panel}
          onPanel={setPanel}
          assistant={
            <>
              {!table && (
                <p className="numeric-note">
                  导入并选择数据后，可询问当前文件或通过对话调整图表。
                </p>
              )}
              <WorkspaceAssistant
                projectID={projectID}
                ai={ai}
                context={context}
                scope={`${library.key}:${selected?.id ?? "empty"}`}
                title="数据助手"
                tools={{
                  specification: ANALYSIS_TOOL_SPECIFICATION,
                  execute: executeTool,
                }}
              />
            </>
          }
        >
          {table && selected ? (
            <>
              <ScientificTools
                settings={settings}
                table={table}
                tableTitles={selected.tables.map((table) => table.title)}
                update={update}
                onTable={(tableIndex) =>
                  update({
                    ...defaultAnalysis(selected.tables[tableIndex]),
                    tableIndex,
                  })
                }
              />
              <div className="numeric-row">
                <button
                  type="button"
                  onClick={() => void saveSettings().catch(() => {})}
                >
                  保存设置
                </button>
                <button
                  type="button"
                  onClick={() =>
                    update({
                      ...defaultAnalysis(table),
                      tableIndex: settings.tableIndex,
                    })
                  }
                >
                  重置
                </button>
              </div>
              <p className="numeric-note">
                原文件已保存。参数更改即时计算，点击“保存设置”保留到下次打开。
              </p>
            </>
          ) : (
            <>
              <h3>分析工具</h3>
              <p className="numeric-note">
                导入文件后选择数据表、X/Y列和分析范围。所有数值处理均可本地运行。
              </p>
            </>
          )}
        </WorkspaceInspector>
      </div>
      {(table || library.loading || importing || status) && <footer className="numeric-status" role="status">
        <span>
          {table
            ? `${table.format} · ${table.rows.length.toLocaleString()}行 · ${table.columns.length}列 · 原始单位`
            : library.loading
              ? "读取项目资料…"
              : "本项目尚无数据"}
        </span>
        <span>
          {importing
            ? "正在导入文件…"
            : status || "拖入文件 · 拖选图表设置范围 · 参数更改即时计算"}
        </span>
      </footer>}
    </div>
  );
}
