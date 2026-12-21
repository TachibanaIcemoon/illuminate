import { useEffect, useId, useMemo, useRef, useState } from "react";
import { anonymizeText as mask } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { axisTitle } from "./document";
import { saveTransferred, selectedMeasurements, type SourceTable } from "./transfer";
import "./calculator.css";

export function TransferDialog({
  projectID,
  table,
  validate,
  close,
  leave,
}: {
  projectID: string;
  table: SourceTable;
  validate: (rows: number[], signal: AbortSignal) => Promise<void>;
  close: () => void;
  leave?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    task = useRef<AbortController | undefined>(undefined),
    heading = useId();
  const [x, setX] = useState(-1),
    [y, setY] = useState(0);
  const [busy, pending] = useState(false),
    [error, issue] = useState("");
  const paper = table.origin === "paper";
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      task.current?.abort();
      dialog.close();
    };
  }, []);
  const preview = useMemo(() => {
    try {
      return { data: selectedMeasurements(table, x, y) };
    } catch (e) {
      return { issue: e instanceof Error ? e.message : "请检查配对的数值。" };
    }
  }, [table, x, y]);
  const choices = table.columns.map((c, i) => (
    <option key={i} value={i}>
      {mask(axisTitle(c.name, c.unit))} · {c.values.size} 行
    </option>
  ));
  async function save() {
    const data = preview.data;
    if (!data || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    issue("");
    pending(true);
    try {
      await validate(data.rows, controller.signal);
      const go = await saveTransferred(projectID, data, controller.signal);
      controller.signal.throwIfAborted();
      close();
      leave?.();
      go();
    } catch (e) {
      if (!controller.signal.aborted) issue(e instanceof Error ? e.message : "无法带入所选数据。");
    } finally {
      if (!controller.signal.aborted) pending(false);
      task.current = undefined;
    }
  }
  return (
    <dialog
      ref={ref}
      className="calc-dialog calc-transfer"
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header>
          <h2 id={heading}>在计算器中打开</h2>
          <button type="button" aria-label="取消带入" disabled={busy} onClick={close}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <small>
          {paper
            ? "只带入已核对、同单位的单个数值。打开前将再次核验原页。"
            : "只带入当前批次已定量的数据，排除待复核、异常及排除项。峰面积不会自动换算。"}
        </small>
        {table.columns.length ? (
          <>
            <label>
              X 轴
              <select
                disabled={busy}
                aria-label="计算器 X 轴"
                value={x}
                onChange={(e) => {
                  setX(Number(e.target.value));
                  issue("");
                }}
              >
                <option value={-1}>{paper ? "原对照行号" : "批次行号"}</option>
                {choices}
              </select>
            </label>
            <label>
              Y 轴
              <select
                disabled={busy}
                aria-label="计算器 Y 轴"
                value={y}
                onChange={(e) => {
                  setY(Number(e.target.value));
                  issue("");
                }}
              >
                {choices}
              </select>
            </label>
            {preview.data ? (
              <div>
                共 {preview.data.rows.length} 对 · 未带入 {table.total - preview.data.rows.length} 行
                <small style={{ display: "block" }}>
                  {x === -1
                    ? "横坐标是行号，不代表时间或连续的实验条件。"
                    : "只按相同来源行配对，保留单位与来源。"}
                  将新建一个独立的计算页。
                </small>
              </div>
            ) : (
              <div className="calc-invalid" role="alert">
                {preview.issue}
              </div>
            )}
          </>
        ) : (
          <div role="status">
            {paper
              ? "至少需要两行已核对且单位相同的数值。"
              : "当前没有两条可以配对的定量结果。请先完成定量与复核。"}
          </div>
        )}
        {error && (
          <div className="calc-invalid" role="alert">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="calc-primary" disabled={!preview.data || busy}>
            {busy ? "正在核对…" : "带入计算器"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
