import { useId, type CSSProperties } from "react";
import { APP_NAME } from "../../shared/brand";
import { lightSource, ribbonStops, ribbonTurns, ribbonWing } from "./brandArtwork";
import "../styles/brand.css";

const sizes = { icon: 20, lockup: 34, appicon: 64, "status-pill": 18 };

interface BrandMarkProps {
  variant?: keyof typeof sizes;
  size?: number;
  message?: string;
}

export function BrandMark({ variant = "icon", size = sizes[variant], message = "正在分析…" }: BrandMarkProps) {
  const gradient = useId();
  const showName = variant === "lockup" || variant === "status-pill";
  return (
    <span
      className="brand-mark"
      data-variant={variant}
      style={{ "--mark-size": `${size}px` } as CSSProperties}
    >
      <svg
        className="illuminate-logo"
        viewBox="0 0 160 160"
        width={size}
        height={size}
        role={showName ? undefined : "img"}
        aria-hidden={showName || undefined}
        aria-label={showName ? undefined : APP_NAME}
        focusable="false"
      >
        <defs>
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="80" y1="4" x2="151" y2="91">
            {ribbonStops.map(({ offset, light, dark }) => (
              <stop key={offset} offset={offset} stopColor={`light-dark(${light}, ${dark})`} />
            ))}
          </linearGradient>
        </defs>
        <g className="brand-symbol">
          {ribbonTurns.map((angle) => (
            <g key={angle} transform={`rotate(${angle} 80 80)`}>
              <path className="brand-wing" d={ribbonWing} fill={`url(#${gradient})`} />
            </g>
          ))}
          <path className="brand-source" d={lightSource} fill="#FFFFFF" />
        </g>
      </svg>
      {showName && <strong className="brand-wordmark">{APP_NAME}</strong>}
      {variant === "status-pill" && <span className="brand-message" title={message}>{message}</span>}
    </span>
  );
}
