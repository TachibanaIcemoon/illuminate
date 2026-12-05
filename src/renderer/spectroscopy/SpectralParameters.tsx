import type { Dispatch, SetStateAction } from "react";
import { messageOf } from "../scientific/types";
import { OverlayControls } from "./OverlayControls";
import { SpectralTools } from "./SpectralTools";
import {
  settingsForSpectrum,
  type Spectrum,
  type SpectralRecord,
  type SpectralSettings,
  type SpectrumKind,
} from "./types";
import type { OverlaySource, useProcessedOverlays } from "./useProcessedOverlays";

export type SpectralToolPanel = "preprocess" | "peaks" | "integration" | "fit";
/** Parameter controls delegate all processing, history and storage back to the workspace. */
export function SpectralParameters({
  spectrum,
  selected,
  settings,
  update,
  tool,
  setTool,
  changeKind,
  busy,
  apply,
  stop,
  previous,
  setPrevious,
  setDrafts,
  overlay,
  overlayLimit,
  setOverlayLimit,
  overlayCandidates,
  onError,
}: {
  spectrum: Spectrum | undefined;
  selected: SpectralRecord | undefined;
  settings: SpectralSettings;
  update: (patch: Partial<SpectralSettings>) => void;
  tool: SpectralToolPanel;
  setTool: Dispatch<SetStateAction<SpectralToolPanel>>;
  changeKind: (kind: SpectrumKind) => void;
  busy: boolean;
  apply: (settings: SpectralSettings, persist?: boolean, remember?: boolean) => void;
  stop: () => void;
  previous: Record<string, SpectralSettings[]>;
  setPrevious: Dispatch<SetStateAction<Record<string, SpectralSettings[]>>>;
  setDrafts: Dispatch<SetStateAction<Record<string, SpectralSettings>>>;
  overlay: ReturnType<typeof useProcessedOverlays>;
  overlayLimit: number;
  setOverlayLimit: Dispatch<SetStateAction<number>>;
  overlayCandidates: OverlaySource[];
  onError: (error: string) => void;
}) {
  return (
    <>
      {spectrum && selected ? (
        <>
          <SpectralTools
            settings={settings}
            update={update}
            tool={tool}
            setTool={setTool}
            kind={spectrum.kind}
            onKind={changeKind}
          />
          <div className="numeric-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => apply(settings)}
            >
              应用处理
            </button>
            {busy && (
              <button type="button" onClick={stop}>
                停止
              </button>
            )}
            <button
              type="button"
              disabled={busy || !previous[spectrum.id]?.length}
              onClick={() => {
                const history = previous[spectrum.id] ?? [],
                  old = history.at(-1);
                if (!old) return;
                setPrevious((current) => ({
                  ...current,
                  [spectrum.id]: history.slice(0, -1),
                }));
                setDrafts((current) => ({
                  ...current,
                  [spectrum.id]: old,
                }));
                apply(old, true, false);
              }}
            >
              撤销
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const next = settingsForSpectrum(spectrum);
                setDrafts((current) => ({
                  ...current,
                  [spectrum.id]: next,
                }));
                apply(next);
              }}
            >
              重置
            </button>
          </div>
          <p className="numeric-note">
            每次处理均从保存的原始谱重新计算，成功后保留参数；最多撤销20次。
          </p>
          <OverlayControls
            candidates={overlayCandidates}
            selectedIDs={overlay.ids}
            maximum={overlayLimit}
            busy={overlay.busy}
            error={overlay.error}
            onStop={overlay.stop}
            onMaximum={(maximum) => {
              setOverlayLimit(maximum);
              if (overlay.ids.length > maximum)
                void overlay
                  .select(overlay.ids.slice(0, maximum), maximum)
                  .catch(() => {});
            }}
            onSelect={(ids) =>
              void overlay.select(ids, overlayLimit).catch((error) => {
                if (
                  !(
                    error instanceof DOMException &&
                    error.name === "AbortError"
                  )
                )
                  onError(messageOf(error));
              })
            }
          />
        </>
      ) : (
        <>
          <h3>谱图处理</h3>
          <p className="numeric-note">
            可进行基线、SG平滑、归一化、峰检出、积分、单峰拟合及数值导出。本地算法独立运行。
          </p>
        </>
      )}
    </>
  );
}
