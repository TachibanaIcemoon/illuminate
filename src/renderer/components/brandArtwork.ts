// Both the inline SVG and the Windows icon are drawn on a 160 × 160 grid.
export const ribbonTurns = [0, 90, 180, 270];
// The inner curve traces a quarter of lightSource at half size, in reverse.
// Keep the overlap on the straight joins only, leaving a real star-shaped opening.
export const ribbonWing = "M80 4 C115 21 105 58 156 80 L111 80.45 L98 80.45 L98 80 C87 78 82 73 80 62 L79.55 62 L79.55 49 Z";
// Star tips lie on x = 80 and y = 80 in both the SVG and the Windows icon.
export const lightSource = "M80 44 C84 66 94 76 116 80 C94 84 84 94 80 116 C76 94 66 84 44 80 C66 76 76 66 80 44 Z";
export const ribbonStops = [
  { offset: 0, light: "#22D3EE", dark: "#38E8FF" },
  { offset: 0.7, light: "#1D75F7", dark: "#257CFF" },
  { offset: 1, light: "#0A2E8A", dark: "#0E42B8" },
];
