import type { Dispatch, RefObject, SetStateAction } from "react";
import { Icon } from "../components/Icon";
import { SourceActions } from "../scientific/WorkspaceParts";
import type { SpectralRecord } from "./types";

/** Source controls only; record ownership and writes remain with the workspace. */
export function SpectralSourceToolbar({
  selected,
  importing,
  loading,
  inputRef,
  paste,
  setPaste,
  project,
  context,
  index,
  patchRecord,
}: {
  selected: SpectralRecord | undefined;
  importing: boolean;
  loading: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  paste: boolean;
  setPaste: Dispatch<SetStateAction<boolean>>;
  project: string;
  context: string;
  index: number;
  patchRecord: (id: string, change: (record: SpectralRecord) => SpectralRecord) => Promise<void>;
}) {
  return (
    <header className="numeric-toolbar">
      <strong className="numeric-title" title={selected?.title}>
        {selected?.title ?? "谱图分析"}
      </strong>
      <button
        type="button"
        disabled={importing || loading}
        onClick={() => inputRef.current?.click()}
      >
        <Icon name="import" size={15} /> 导入
      </button>
      <button
        type="button"
        data-active={paste}
        onClick={() => setPaste((value) => !value)}
      >
        粘贴数值谱
      </button>
      {selected && (
        <SourceActions
          record={selected}
          namespace="spectroscopy"
          projectID={project}
          summary={context}
          onBeforeResearch={() =>
            patchRecord(selected.id, (record) => ({
              ...record,
              spectrumIndex: index,
              updatedAt: new Date().toISOString(),
            }))
          }
          onRename={(title) =>
            void patchRecord(selected.id, (record) => ({
                ...record,
                title,
                updatedAt: new Date().toISOString(),
              }))
              .catch(() => {})
          }
        />
      )}
    </header>
  );
}

export function SpectralPasteInput({
  paste,
  pasted,
  importing,
  setPasted,
  importFiles,
  setPaste,
}: {
  paste: boolean;
  pasted: string;
  importing: boolean;
  setPasted: Dispatch<SetStateAction<string>>;
  importFiles: (files: File[]) => Promise<void>;
  setPaste: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <>
      {paste && (
        <div className="numeric-paste">
          <label>
            粘贴X/Y数值
            <textarea
              aria-label="粘贴数值谱"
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
                new File([pasted], "粘贴谱图.txt", { type: "text/plain" }),
              ]);
              setPaste(false);
            }}
          >
            导入粘贴内容
          </button>
        </div>
      )}
    </>
  );
}

export function SpectralEmptyState({
  importing,
  loading,
  inputRef,
}: {
  importing: boolean;
  loading: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="numeric-empty">
      <Icon name="document" size={38} />
      <h2>导入实验或计算谱图</h2>
      <p>
        支持数值CSV/TXT、JCAMP-DX、MGF/MSP、OMNIC
        SPA、mzML和Gaussian离散振动/TDDFT。工作簿、JSON与gzip数值谱也可读取。
      </p>
      <button
        type="button"
        disabled={importing || loading}
        onClick={() => inputRef.current?.click()}
      >
        选择谱图文件
      </button>
      <p>
        厂商原始NMR
        FID、二维谱与Numpress编码请先导出标准数值谱。无需安装Python；不调用远程结构模型。
      </p>
    </div>
  );
}
