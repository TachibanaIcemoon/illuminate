export type GraphTheme = "light" | "dark";
export type GraphAppearance = "system" | GraphTheme;

export interface GraphThemePalette {
  background: string;
  outline: string;
  edge: string;
  edgeMuted: string;
  selection: string;
  labelBackground: string;
  labelBorder: string;
  labelText: string;
  secondary: string;
  isolated: string;
  nodeColors: readonly string[];
}

export const GRAPH_THEME_PALETTES: Readonly<Record<GraphTheme, GraphThemePalette>> = {
  light: {
    background: "#f5f9ff",
    outline: "#ffffff",
    edge: "#6f96d3",
    edgeMuted: "#c5d0dc",
    selection: "#075ee5",
    labelBackground: "rgba(255, 255, 255, 0.96)",
    labelBorder: "#c9d2dd",
    labelText: "#17202a",
    secondary: "#5e6875",
    isolated: "#7994ba",
    nodeColors: ["#246bfa", "#00a596", "#8665ea", "#eb8538", "#159ddc", "#dc5894"],
  },
  dark: {
    background: "#0a1428",
    outline: "#111e39",
    edge: "#5074ae",
    edgeMuted: "#233858",
    selection: "#8beaff",
    labelBackground: "rgba(49, 55, 64, 0.97)",
    labelBorder: "#4b5562",
    labelText: "#e8edf3",
    secondary: "#a5afbc",
    isolated: "#89a4ce",
    nodeColors: ["#559dff", "#28dbbe", "#ae95ff", "#ffb45e", "#44d6f5", "#fd89b8"],
  },
};

export function graphNameHash(name: string): number {
  let hash = 0;
  for (const character of name) {
    hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash;
}

export function graphNodeColor(name: string, theme: GraphTheme, component?: number): string {
  const {nodeColors, isolated} = GRAPH_THEME_PALETTES[theme];
  if (component === -1) return isolated;
  return nodeColors[(component ?? graphNameHash(name)) % nodeColors.length];
}

export function documentGraphTheme(value: string | null | undefined): GraphTheme | null {
  const normalized = value?.trim().toLowerCase();
  return normalized === "light" || normalized === "dark" ? normalized : null;
}

export function resolveGraphTheme(
  appearance: GraphAppearance,
  documentTheme: GraphTheme | null,
  systemDark: boolean,
): GraphTheme {
  if (appearance !== "system") return appearance;
  return documentTheme ?? (systemDark ? "dark" : "light");
}
