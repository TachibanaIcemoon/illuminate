import type { SVGProps } from "react";

export type IconName =
  | "tasks" | "keyboard" | "more" | "plus" | "history" | "section-add" | "download" | "arrow-right" | "sliders" | "shield" | "logout"
  | "home"
  | "flask"
  | "library"
  | "bookmark"
  | "book"
  | "copy"
  | "paperclip"
  | "send"
  | "grid"
  | "compose"
  | "expand"
  | "star"
  | "network"
  | "search"
  | "molecule"
  | "folder"
  | "settings"
  | "import"
  | "panel"
  | "document"
  | "spark"
  | "note"
  | "close"
  | "chevron"
  | "first-frame"
  | "previous-frame"
  | "play"
  | "pause"
  | "next-frame"
  | "last-frame"
  | "warning"
  | "check"
  | "refresh"
  | "menu"
  | "chat"
  | "chat-add"
  | "chart"
  | "calculator"
  | "spectrum"
  | "drawing"
  | "cube"
  | "terminal"
  | "wave";

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
  filled?: boolean;
}

export function Icon({ name, size = 18, filled = false, ...props }: IconProps) {
  const common = {
    fill: filled ? "currentColor" : "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      {...props}
    >
      <g {...common}>{paths[name]}</g>
    </svg>
  );
}

const paths: Record<IconName, React.ReactNode> = {
  calculator: <><path d="M3 15h18M8 3v18" opacity=".7"/><path d="M2 20C7 20 7 5 11 5s3 12 7 12q3 0 4-9" strokeWidth="2.2"/></>,
  more: <path d="M5 12h.05M12 12h.05M19 12h.05" strokeWidth="3"/>,
  plus: <path d="M12 4v16M4 12h16"/>,
  history: <><path d="M3 10a9 9 0 1 1 1.3 7M3 5v5h5"/><path d="M12 7v5l3 2"/></>,
  "section-add": <><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M3 14h8M3 19h6M18 13v8M14 17h8"/></>,
  bookmark: <path d="M6 4a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 4v17l-6-4-6 4V4Z"/>,
  keyboard: <><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8"/></>,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>,
  "arrow-right": <path d="M4 12h16m-6-6 6 6-6 6"/>,
  tasks: <><path d="m3 6 1.8 1.8L8 4.5M11 6h10M3 12l1.8 1.8L8 10.5M11 12h10M3 18l1.8 1.8L8 16.5M11 18h10"/></>,
  sliders: <><path d="M3 7h4m6 0h8M3 17h9m6 0h3"/><circle cx="10" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></>,
  shield: <path d="m12 3 8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Zm-3 9 2 2 4-4"/>,
  logout: <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m0-8h11l-4-4m4 4-4 4"/>,
  send: <path d="M12 19V5M5 12l7-7 7 7" strokeWidth={2.1}/>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
  compose: <><path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6"/><path d="m14.5 5.5 4 4M9 15l1-4L18 3a2.83 2.83 0 0 1 4 4l-8 8-5 1z"/></>,
  paperclip: <path d="m20.4 11-8.9 8.9a5.7 5.7 0 0 1-8.1-8.1l9.7-9.2a3.9 3.9 0 0 1 5.5 5.5l-9.5 9.4a2 2 0 0 1-2.8-2.8l8.6-8.5" />,
  copy: <><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" /></>,
  expand: <path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6" />,
  book: (
    <path d="M12 6C9.5 4.3 5 4 2.5 5v14c2.5-1 7-.7 9.5 1 2.5-1.7 7-2 9.5-1V5c-2.5-1-7-.7-9.5 1Zm0 0v14" />
  ),
  home: <path d="M3.5 10.5 12 3l8.5 7.5v9h-6v-6h-5v6h-6z" />,
  flask: <path d="M9 3h6M10 3v7l-5.5 8.5A1.6 1.6 0 0 0 6 21h12a1.6 1.6 0 0 0 1.5-2.5L14 10V3M8 15h8" />,
  library: (
    <>
      <path d="M4.5 5.5h5v14h-5zM9.5 5.5h5v14h-5zM15.5 6.5l4-1 2.5 13.5-4 1z" />
      <path d="M6.5 8.5h1M11.5 8.5h1M18.2 9l1-.2" />
    </>
  ),
  star: (
    <path d="m12 3 2.75 5.58 6.16.9-4.46 4.34 1.05 6.14L12 17.07l-5.5 2.89 1.05-6.14-4.46-4.34 6.16-.9z" />
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2.2" />
      <circle cx="5" cy="18" r="2.2" />
      <circle cx="19" cy="18" r="2.2" />
      <circle cx="12" cy="13" r="2.2" />
      <path d="m12 7.2 0 3.6M10.1 14.1l-3.2 2.7M13.9 14.1l3.2 2.7M7 17l4-3M17 17l-4-3" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.3 15.3 4.7 4.7" />
    </>
  ),
  molecule: (
    <>
      <ellipse cx="12" cy="12" rx="9" ry="3.8" />
      <ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(120 12 12)" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  folder: <path d="M3.5 7.5h6l2-2h9v13h-17z" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.2v2M12 18.8v2M3.2 12h2M18.8 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M18.2 5.8l-1.4 1.4M7.2 16.8l-1.4 1.4" />
    </>
  ),
  import: (
    <>
      <path d="M12 3v12M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4 17.5v3h16v-3" />
    </>
  ),
  panel: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <path d="M15.5 4v16M18 8h1M18 11h1" />
    </>
  ),
  document: (
    <>
      <path d="M6 2.8h8l4 4V21H6z" />
      <path d="M14 2.8V7h4M9 11h6M9 14h6M9 17h4" />
    </>
  ),
  spark: (
    <>
      <path d="m12 2 1.3 4.7L18 8l-4.7 1.3L12 14l-1.3-4.7L6 8l4.7-1.3z" />
      <path d="m18.5 14 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7z" />
    </>
  ),
  note: (
    <>
      <path d="M5 3.5h14v17H5z" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  "first-frame": <path d="M5 5v14m13-13-7 6 7 6" strokeWidth={2.1} />,
  "previous-frame": <path d="m15 5-7 7 7 7" strokeWidth={2.2} />,
  play: <path d="M7 5.3a1.2 1.2 0 0 1 1.8-1l11 6.7a1.18 1.18 0 0 1 0 2l-11 6.7A1.2 1.2 0 0 1 7 18.7Z" fill="currentColor" stroke="none" />,
  pause: <path d="M8.3 5.5v13m7.4-13v13" strokeWidth={4} />,
  "next-frame": <path d="m9 5 7 7-7 7" strokeWidth={2.2} />,
  "last-frame": <path d="M19 5v14M6 6l7 6-7 6" strokeWidth={2.1} />,
  warning: (
    <>
      <path d="M12 3 2.8 20h18.4z" />
      <path d="M12 9v5M12 17.2v.1" />
    </>
  ),
  check: <path d="m4 12.5 5 5L20 6.5" />,
  refresh: (
    <>
      <path d="M19 8a8 8 0 1 0 .3 7" />
      <path d="M19 3v5h-5" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  chat: <path d="M4 4.5h16v12H9l-5 4zM8 8.5h8M8 12h5" />,
  "chat-add": <path d="M4 4.5h16v12H9l-5 4zM9 10.5h6m-3-3v6" />,
  chart: (
    <>
      <path d="M4 3v17h17M7 16l4-6 4 3 5-8" />
      <circle cx="11" cy="10" r="1" />
      <circle cx="15" cy="13" r="1" />
    </>
  ),
  spectrum: <path d="M3 20h18M3 15h4l2-10 2 13 2-8 2 6 2-4h4" />,
  terminal: <path d="M3.5 5h17v14h-17zM7 9l3 3-3 3m5-1h5" />,
  drawing: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM12 6l5 3v6l-5 3-5-3V9z" />
    </>
  ),
  cube: (
    <>
      <path d="m12 3 9 5v9l-9 5-9-5V8zM3 8l9 5 9-5M12 13v9" />
      <path d="m7 5.8 9 5" />
    </>
  ),
  wave: (
    <>
      <path d="M2 12h4l2-7 4 14 4-14 2 7h4" />
      <path d="M4 20h16" />
    </>
  ),
};
