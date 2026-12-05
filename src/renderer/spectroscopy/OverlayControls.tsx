import { NumberField } from "../scientific/WorkspaceParts";
import type { OverlaySource } from "./useProcessedOverlays";

export function OverlayControls({
  candidates,
  selectedIDs,
  maximum,
  onMaximum,
  onSelect,
  busy,
  error,
  onStop,
}: {
  candidates: OverlaySource[];
  selectedIDs: string[];
  maximum: number;
  onMaximum: (maximum: number) => void;
  onSelect: (ids: string[]) => void;
  busy: boolean;
  error: string;
  onStop: () => void;
}) {
  return (
    <details>
      <summary>处理后谱图叠加 · 已选{selectedIDs.length}条</summary>
      <NumberField
        label="叠加上限"
        value={maximum}
        min={1}
        max={12}
        step="1"
        onChange={(value) =>
          onMaximum(Math.min(12, Math.max(1, Math.round(value))))
        }
      />
      <div className="numeric-checks">
        {candidates.map(({ spectrum, settings }) => (
          <label key={spectrum.id}>
            <input
              type="checkbox"
              checked={selectedIDs.includes(spectrum.id)}
              disabled={
                !selectedIDs.includes(spectrum.id) &&
                selectedIDs.length >= maximum
              }
              onChange={(event) =>
                onSelect(
                  event.currentTarget.checked
                    ? [...selectedIDs, spectrum.id]
                    : selectedIDs.filter((id) => id !== spectrum.id),
                )
              }
            />
            {spectrum.title} · {settings.baseline}/{settings.normalization}
          </label>
        ))}
      </div>
      {busy && (
        <div className="numeric-row">
          <span className="numeric-note">按各条已保存参数处理…</span>
          <button type="button" onClick={onStop}>
            停止叠加处理
          </button>
        </div>
      )}
      {error && (
        <p className="numeric-error" role="alert">
          {error}
        </p>
      )}
      <p className="numeric-note">
        每条谱独立使用自己的已保存基线、平滑、校准、范围与归一化；当前谱之外默认最多6条，可调至12条。
        仅列出同谱种和相同X/Y单位，图例注明各条归一化。不同校准与归一化须据实验条件核对。
      </p>
    </details>
  );
}
