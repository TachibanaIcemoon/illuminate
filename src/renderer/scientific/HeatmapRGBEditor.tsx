import type { RGB } from "./heatmapSurface";

const hex = (color: RGB) =>
  "#" + color.map((channel) => channel.toString(16).padStart(2, "0")).join("");
export function HeatmapRGBEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: RGB;
  onChange: (color: RGB) => void;
}) {
  return (
    <div className="numeric-rgb-editor">
      <label className="numeric-field">
        <span>{label}</span>
        <input
          type="color"
          aria-label={`${label}颜色`}
          value={hex(value)}
          onChange={(event) => {
            const color = event.currentTarget.value;
            onChange(
              [1, 3, 5].map((at) =>
                parseInt(color.slice(at, at + 2), 16),
              ) as RGB,
            );
          }}
        />
      </label>
      <div className="numeric-rgb-components">
        {(["R", "G", "B"] as const).map((channel, index) => (
          <label key={channel}>
            {channel}
            <input
              type="number"
              min={0}
              max={255}
              step={1}
              aria-label={`${label} ${channel}，0至255`}
              value={value[index]}
              onChange={(event) => {
                const color = [...value] as RGB;
                color[index] = Math.max(
                  0,
                  Math.min(255, Math.round(Number(event.currentTarget.value))),
                );
                onChange(color);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
