import type { Dispatch, SetStateAction, RefObject } from "react";
import { Icon } from "../components/Icon";
import { newDrawing, type ChemicalDrawing } from "./types";
import type { useDocuments } from "./useDocuments";
interface Props {
  doc?: ChemicalDrawing;
  store: ReturnType<typeof useDocuments<ChemicalDrawing>>;
  busy: boolean;
  fileInput: RefObject<HTMLInputElement | null>;
  setSmilesDialog: Dispatch<SetStateAction<boolean>>;
  fail(error: unknown): void;
  edit(
    action: ChemicalDrawing | ((d: ChemicalDrawing) => ChemicalDrawing),
  ): void;
  exportDrawing(format: string): Promise<void>;
  projectID: string;
  warnings: string[];
  cancel(): void;
  importFiles(files: File[]): Promise<void>;
}
export function DrawingToolbar({
  doc,
  store,
  busy,
  fileInput,
  setSmilesDialog,
  fail,
  edit,
  exportDrawing,
  projectID,
  warnings,
  cancel,
  importFiles,
}: Props) {
  return (
    <header className="structure-toolbar">
      {doc ? (
        <input
          className="structure-title"
          key={`${doc.id}-${doc.title}-title`}
          aria-label="结构标题"
          defaultValue={doc.title}
          onBlur={(e) => {
            const title = e.target.value.trim();
            if (title && title !== doc.title) edit((d) => ({ ...d, title }));
          }}
        />
      ) : (
        <strong className="structure-title">结构绘制</strong>
      )}
      <button
        disabled={!store.ready || busy}
        onClick={() => {
          try {
            store.add(newDrawing());
          } catch (e) {
            fail(e);
          }
        }}
      >
        <Icon name="document" size={15} />
        新建
      </button>
      <button
        disabled={!store.ready || busy}
        onClick={() => fileInput.current?.click()}
      >
        <Icon name="import" size={15} />
        导入
      </button>
      <button
        disabled={!store.ready || busy}
        onClick={() => setSmilesDialog(true)}
      >
        SMILES
      </button>
      <button
        disabled={!store.canUndo || busy}
        onClick={store.undo}
        title="Ctrl+Z"
      >
        撤销
      </button>
      <button disabled={!store.canRedo || busy} onClick={store.redo}>
        重做
      </button>
      <select
        value=""
        aria-label="导出结构"
        disabled={!doc || busy}
        onChange={(e) => {
          void exportDrawing(e.target.value);
        }}
      >
        <option value="">导出…</option>
        <option value="cdxml">CDXML</option>
        <option value="cdx">ChemDraw CDX</option>
        <option value="mol">MOL V2000</option>
        <option value="sdf">SDF</option>
        <option value="smi">异构SMILES</option>
        <option value="mol3d">3D MOL</option>
        <option value="json">illuminate JSON</option>
        <option value="svg">SVG</option>
        <option value="png">PNG</option>
      </select>
      <button
        disabled={!doc}
        onClick={() =>
          window.dispatchEvent(
            new CustomEvent("illuminate:research-context", {
              detail: {
                projectID,
                context: {
                  kind: "drawing",
                  namespace: "drawing",
                  sourceID: doc!.id,
                  title: doc!.title,
                  summary: JSON.stringify({
                    atoms: doc!.atoms.map((a) => ({
                      element: a.element,
                      charge: a.charge,
                      isotope: a.isotope,
                    })),
                    bonds: doc!.bonds,
                    warnings: [...doc!.warnings, ...warnings],
                    reaction: doc!.reaction,
                  }),
                },
              },
            }),
          )
        }
      >
        <Icon name="spark" size={15} />
        研究
      </button>
      {busy && <button onClick={cancel}>取消计算</button>}
      <input
        ref={fileInput}
        hidden
        type="file"
        multiple
        accept=".mol,.sdf,.cdxml,.cdx,.smi,.smiles,.json"
        onChange={(e) => {
          void importFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </header>
  );
}
