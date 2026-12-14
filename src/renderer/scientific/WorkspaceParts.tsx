import { useEffect, useRef, useState, type RefObject } from "react";
import { downloadBlob } from "../molecule/plotExports";
import { numberLabel, type NumericTable, type SourceRecord } from "./types";

export function ChoiceField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | number;
  options: readonly (readonly [string | number, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="numeric-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {options.map(([value, title]) => (
          <option key={value} value={value}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = "any",
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: string;
}) {
  return (
    <label className="numeric-field">
      <span>{label}</span>
      <input
        aria-label={label}
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

export function ToggleField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="numeric-field">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={value}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

export function WorkspaceLibrary<T extends SourceRecord>({
  title,
  records,
  selectedID,
  onSelect,
  onRemove,
  onImport,
  inputRef,
  search,
  onSearch,
  busy,
  loading,
}: {
  title: string;
  records: T[];
  selectedID: string;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onImport: (files: File[]) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  search: string;
  onSearch: (text: string) => void;
  busy: boolean;
  loading: boolean;
}) {
  return (
    <aside className="numeric-library">
      <header>
        <h3>
          {title}
          <span>{records.length}</span>
        </h3>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          aria-label={`导入${title}文件`}
          onChange={(event) => {
            onImport(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
        <input
          type="search"
          aria-label={`搜索${title}`}
          placeholder="搜索文件"
          value={search}
          onChange={(event) => onSearch(event.currentTarget.value)}
        />
      </header>
      <div className="numeric-records">
        {loading && (
          <p className="numeric-note" role="status">
            正在读取项目文件…
          </p>
        )}
        {!loading && !records.length && (
          <p className="numeric-note">导入数值文件后在此选择。</p>
        )}
        {records
          .filter((record) =>
            `${record.title} ${record.sourceName}`
              .toLowerCase()
              .includes(search.toLowerCase()),
          )
          .map((record) => (
            <div className="numeric-record" key={record.id}>
              <button
                type="button"
                data-active={selectedID === record.id}
                aria-pressed={selectedID === record.id}
                title={`${record.title}\n${record.sourceName}`}
                onClick={() => onSelect(record.id)}
              >
                <strong>{record.title}</strong>
                <span>{record.sourceName}</span>
              </button>
              <button
                type="button"
                aria-label={`移除${record.title}的项目副本`}
                title="从此项目移除副本；原文件保留"
                onClick={() => onRemove(record.id)}
              >
                ×
              </button>
            </div>
          ))}
      </div>
      <footer>
        <p>{busy ? "正在导入文件…" : "按项目保存原文件。大型 CSV 和 TSV 分段读取。"}</p>
      </footer>
    </aside>
  );
}

export function ColumnSelect({
  label,
  table,
  value,
  onChange,
  rowNumber = false,
}: {
  label: string;
  table: NumericTable;
  value: number;
  onChange: (value: number) => void;
  rowNumber?: boolean;
}) {
  return (
    <label className="numeric-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      >
        {rowNumber && <option value={-1}>行号（从1开始）</option>}
        {table.columns.map((column, index) => (
          <option value={index} key={index}>
            {column}
          </option>
        ))}
      </select>
    </label>
  );
}
export function BoundInputs({
  label,
  lower,
  upper,
  onChange,
}: {
  label: string;
  lower: string;
  upper: string;
  onChange: (lower: string, upper: string) => void;
}) {
  return (
    <div>
      <span className="numeric-note">{label}（留空为全范围）</span>
      <div className="numeric-range">
        <input
          aria-label={`${label}起点`}
          placeholder="起点"
          value={lower}
          onChange={(event) => onChange(event.currentTarget.value, upper)}
        />
        <input
          aria-label={`${label}终点`}
          placeholder="终点"
          value={upper}
          onChange={(event) => onChange(lower, event.currentTarget.value)}
        />
      </div>
    </div>
  );
}
export function TablePreview({ table }: { table: NumericTable }) {
  return (
    <details>
      <summary>
        原始数据预览 · {table.rows.length}行 × {table.columns.length}列
      </summary>
      <div className="numeric-table-wrap">
        <table className="numeric-table">
          <thead>
            <tr>
              <th>行</th>
              {table.columns.map((column, i) => (
                <th key={i}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(0, 100).map((row, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                {row.map((value, j) => (
                  <td key={j}>{numberLabel(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="numeric-note">
        仅预览前100行；统计与导出使用完整数据。—表示缺失值。
      </p>
    </details>
  );
}
export function SourceActions({
  record,
  onRename,
  namespace,
  projectID,
  summary,
  onBeforeResearch,
}: {
  record: SourceRecord;
  onRename: (title: string) => void;
  namespace: "analysis" | "spectroscopy";
  projectID: string;
  summary: string;
  onBeforeResearch?: () => Promise<void>;
}) {
  const [renaming, setRenaming] = useState(false),
    [title, setTitle] = useState(record.title);
  const [handingOff, setHandingOff] = useState(false);
  const mounted = useRef(true),
    currentID = useRef(record.id);
  currentID.current = record.id;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setRenaming(false);
    setTitle(record.title);
  }, [record.id, record.title]);
  const discuss = async () => {
    const id = record.id;
    setHandingOff(true);
    try {
      await onBeforeResearch?.();
      if (!mounted.current || currentID.current !== id) return;
      window.dispatchEvent(
        new CustomEvent("illuminate:research-context", {
          detail: {
            projectID,
            context: {
              kind: namespace === "analysis" ? "data" : "spectrum",
              sourceID: id,
              namespace,
              title: record.title,
              summary,
            },
          },
        }),
      );
    } catch {
      /* The document store exposes concrete save errors in the active workspace. */
    } finally {
      if (mounted.current) setHandingOff(false);
    }
  };
  return (
    <div className="numeric-row">
      <button
        type="button"
        onClick={() => downloadBlob(record.source, record.sourceName)}
      >
        原文件
      </button>
      {renaming ? (
        <form
          className="numeric-row"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() && title.trim() !== record.title)
              onRename(title.trim());
            setRenaming(false);
          }}
        >
          <input
            aria-label="项目副本名称"
            value={title}
            autoFocus
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
          <button type="submit" disabled={!title.trim()}>
            保存名称
          </button>
          <button type="button" onClick={() => setRenaming(false)}>
            取消
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => {
            setTitle(record.title);
            setRenaming(true);
          }}
        >
          重命名
        </button>
      )}
      <button
        type="button"
        disabled={handingOff}
        onClick={() => void discuss()}
      >
        {handingOff ? "正在关联来源…" : "在研究助手中讨论"}
      </button>
    </div>
  );
}
