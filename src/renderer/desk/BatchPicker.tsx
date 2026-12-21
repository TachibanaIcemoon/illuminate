import { useEffect, useState } from "react";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { downloadBlob } from "../utils/download";
import type { Job, Source } from "./domain";
import type { ResearchDesk } from "./engine";

export function BatchPicker({
  job,
  desk,
  select,
}: {
  job: Job;
  desk: ResearchDesk;
  select: (value: Job["batchSelection"]) => void;
}) {
  const [items, setItems] = useState<HplcBatchSummary[]>([]);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    let current = true;
    desk
      .batches(job.projectID)
      .then((list) => {
        if (current) setItems(list);
      })
      .catch(() => {
        if (current) setIssue("无法读取本项目批次，请检查 HPLC 工作区。");
      });
    return () => {
      current = false;
    };
  }, [job.projectID, desk]);
  const ids = job.batchSelection;
  return (
    <details className="desk-card run-batch-list">
      <summary>HPLC 数据范围 · {ids ? "已选 " + ids.length + " 个批次" : "本项目对话已关联的批次"}</summary>
      {issue || !items.length ? (
        <small>{issue || "尚未发现可用批次。在 HPLC 工作区导入数据后重新打开任务。"}</small>
      ) : (
        <>
          <div className="desk-scroll">
            {items.map((item) => {
              const selected = ids?.some((b) => b.id === item.id);
              return (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={!!selected}
                    disabled={!selected && (ids?.length ?? 0) >= 12}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...(ids ?? []), { id: item.id, revision: item.revision }]
                          : ids?.filter((b) => b.id !== item.id),
                      )
                    }
                  />
                  {anonymizeText(item.name)}
                  <small>
                    {item.samples} 个样品{item.revision !== undefined ? " · 修订 " + item.revision : ""}
                  </small>
                </label>
              );
            })}
          </div>
          <button onClick={() => select(undefined)}>恢复默认范围</button>
          <small>最多 12 个，执行时重新核对项目与修订。</small>
        </>
      )}
    </details>
  );
}

export function BatchResult({
  source,
  desk,
  id,
  open,
}: {
  source: Source;
  desk: ResearchDesk;
  id: string;
  open: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const verify = async (exportTable: boolean) => {
    if (!source.batch || busy) return;
    setBusy(true);
    try {
      const batch = await desk.checkedBatch(id, source.batch);
      if (exportTable) {
        const api = desk.batchClient(id);
        if (!api) throw Error("未连接 HPLC 服务。");
        await api.export([batch.id], "xlsx");
      } else {
        desk.close();
        open(batch.id);
      }
    } catch (e) {
      desk.alert(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="desk-row run-source">
      <b>{anonymizeText(source.title)}</b>
      <button disabled={busy} onClick={() => void verify(false)}>
        查看数据
      </button>
      <button disabled={busy} onClick={() => void verify(true)}>
        <Icon name="download" size={14} />
        导出 Excel
      </button>
    </div>
  );
}

export async function exportPapers(list: Source[]) {
  const { xlsxBytes } = await import("../reaction/files");
  const data = xlsxBytes([
    ["序号", "题名", "年份", "DOI", "DOI 核验", "摘要或说明"],
    ...list.map((s, i) => [i + 1, s.title, s.year, s.doi, s.confirmedDoi ? "已核验" : "未核验", s.text]),
  ]);
  const XLSX = await import("xlsx");
  const verified = XLSX.read(data, { type: "array" });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(verified.Sheets[verified.SheetNames[0]], {
    header: 1,
    raw: true,
  });
  if (
    rows.length !== list.length + 1 ||
    list.some((p, i) => rows[i + 1]?.[1] !== p.title || (rows[i + 1]?.[3] ?? "") !== (p.doi ?? ""))
  )
    throw Error("导出前检查未通过，请核对题名和 DOI。");
  downloadBlob(
    "候选文献.xlsx",
    new Blob([new Uint8Array(data)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
}
