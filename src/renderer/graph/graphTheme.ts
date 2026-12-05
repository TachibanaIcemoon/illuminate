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
  nodeColors: readonly string[];
}

export const GRAPH_THEME_PALETTES: Readonly<Record<GraphTheme, GraphThemePalette>> = {
  light: {
    background: "#f7f9fc",
    outline: "#ffffff",
    edge: "#9eafc3",
    edgeMuted: "#c5d0dc",
    selection: "#1769e0",
    labelBackground: "rgba(255, 255, 255, 0.96)",
    labelBorder: "#c9d2dd",
    labelText: "#17202a",
    secondary: "#5e6875",
    nodeColors: ["#4f79a8", "#6b8eb3", "#879baa"],
  },
  dark: {
    background: "#20242a",
    outline: "#2d3239",
    edge: "#657487",
    edgeMuted: "#414a56",
    selection: "#63a7ff",
    labelBackground: "rgba(49, 55, 64, 0.97)",
    labelBorder: "#4b5562",
    labelText: "#e8edf3",
    secondary: "#a5afbc",
    nodeColors: ["#84a8c9", "#98b2ca", "#929fae"],
  },
};

export function graphNameHash(name: string): number {
  let hash = 0;
  for (const character of name) {
    hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash;
}

export function graphNodeColor(name: string, theme: GraphTheme): string {
  const colors = GRAPH_THEME_PALETTES[theme].nodeColors;
  return colors[graphNameHash(name) % colors.length];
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
