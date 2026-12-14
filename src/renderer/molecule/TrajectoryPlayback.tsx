import { Icon } from "../components/Icon";

interface PlaybackProps {
  frame: number;
  total: number;
  playing: boolean;
  fps: number;
  onFrame(frame: number): void;
  onToggle(): void;
  onSpeed(fps: number): void;
}

export function TrajectoryPlayback({ frame, total, playing, fps, onFrame, onToggle, onSpeed }: PlaybackProps) {
  const disabled = total < 2;
  const progress = disabled ? 0 : (frame / (total - 1)) * 100;
  const controls = [
    ["第一帧", "first-frame", () => onFrame(0)],
    ["上一帧", "previous-frame", () => onFrame((frame - 1 + total) % total)],
    [playing ? "暂停轨迹" : "播放轨迹", playing ? "pause" : "play", onToggle],
    ["下一帧", "next-frame", () => onFrame((frame + 1) % total)],
    ["末帧", "last-frame", () => onFrame(total - 1)],
  ] as const;

  return (
    <div className="molecule-workspace__transport" role="group" aria-label="轨迹播放控制">
      <div className="traj-playback-buttons">
        {controls.map(([label, icon, action]) => {
          const toggle = icon === "play" || icon === "pause";
          return (
            <button
              key={toggle ? "toggle" : icon}
              type="button"
              className={toggle ? "molecule-workspace__play" : undefined}
              aria-label={label}
              title={toggle ? label + "（画布聚焦时按空格）" : label}
              disabled={disabled}
              onClick={action}
            >
              <Icon name={icon} size={toggle ? 20 : 18} />
            </button>
          );
        })}
      </div>
      <input
        type="range"
        aria-label="当前轨迹帧"
        aria-valuetext={`第 ${frame + 1} 帧，共 ${total} 帧`}
        min={0}
        max={total - 1}
        value={frame}
        disabled={disabled}
        style={{ backgroundSize: `${progress}% 4px, 100% 4px` }}
        onChange={(e) => onFrame(Number(e.currentTarget.value))}
      />
      <label className="molecule-frame-number">
        <input
          type="number"
          aria-label="跳转帧号"
          min={1}
          max={total}
          value={frame + 1}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onFrame((Number(e.currentTarget.value) || 1) - 1)}
        />
        <span>/ {total.toLocaleString("zh-CN")}</span>
      </label>
      <select
        className="molecule-play-speed"
        aria-label="轨迹播放速度"
        title="播放速度"
        value={fps}
        onChange={(e) => onSpeed(Number(e.currentTarget.value))}
      >
        {[1, 5, 10, 15, 20, 30, 60].map((rate) => (
          <option key={rate} value={rate}>{rate} 帧/秒</option>
        ))}
      </select>
    </div>
  );
}
