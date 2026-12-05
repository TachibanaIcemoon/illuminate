import type { HeatmapResult } from "./math";

export type RGB = [number, number, number];
export type HeatmapPalette =
  | "blue"
  | "viridis"
  | "thermal"
  | "diverging"
  | "custom";
export const DEFAULT_HEATMAP_COLORS: [RGB, RGB, RGB] = [
  [0, 0, 255],
  [255, 255, 255],
  [255, 0, 0],
];
const PALETTES: Record<Exclude<HeatmapPalette, "custom">, RGB[]> = {
  blue: [
    [240, 247, 255],
    [89, 168, 227],
    [15, 61, 135],
  ],
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 141],
    [94, 201, 98],
    [253, 231, 37],
  ],
  thermal: [
    [31, 20, 74],
    [191, 56, 92],
    [255, 240, 166],
  ],
  diverging: [
    [33, 102, 171],
    [255, 255, 255],
    [179, 23, 43],
  ],
};
export function validateRGB(value: unknown): RGB {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    value.some(
      (channel) =>
        typeof channel !== "number" ||
        !Number.isInteger(channel) ||
        channel < 0 ||
        channel > 255,
    )
  ) {
    throw new Error("RGB请使用三个0–255整数，例如[30,120,240]。");
  }
  return [...value] as RGB;
}
export function heatmapStops(
  palette: string,
  custom: readonly RGB[] = DEFAULT_HEATMAP_COLORS,
  reverse = false,
): RGB[] {
  const colors =
    palette === "custom"
      ? custom.map(validateRGB)
      : PALETTES[palette as keyof typeof PALETTES];
  if (!colors || colors.length < 2) throw new Error("热图配色无效。");
  return reverse ? [...colors].reverse() : colors;
}
export function gradientColor(stops: readonly RGB[], value: number): RGB {
  const t = Math.max(0, Math.min(1, value)) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(t)),
    fraction = t - index;
  return stops[index].map((channel, i) =>
    Math.round(channel * (1 - fraction) + stops[index + 1][i] * fraction),
  ) as RGB;
}
export interface HeatmapSurface {
  width: number;
  height: number;
  values: Float64Array;
  coverage: Float64Array;
}

/** Port of Swift HeatmapSurface: weighted separable Gaussian convolution, only for rendering. */
export function makeHeatmapSurface(result: HeatmapResult): HeatmapSurface {
  const { binsX: width, binsY: height, smoothing: sigma } = result.settings;
  if (!Number.isFinite(sigma) || sigma < 0.3 || sigma > 2.5)
    throw new Error("平滑强度须为0.3–2.5。");
  const length = width * height;
  let numerator = new Float64Array(length),
    support = new Float64Array(length),
    scale = 1;
  for (const cell of result.cells)
    scale = Math.max(scale, Math.abs(cell.value));
  for (const cell of result.cells) {
    numerator[cell.id] = cell.value / scale;
    support[cell.id] = 1;
  }
  const radius = Math.ceil(3 * sigma);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const normalizer = kernel.reduce((sum, value) => sum + value, 0);
  const convolve = (input: Float64Array, horizontal: boolean) => {
    const output = new Float64Array(length);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        for (let offset = -radius; offset <= radius; offset++) {
          const xx = horizontal
            ? Math.min(width - 1, Math.max(0, x + offset))
            : x;
          const yy = horizontal
            ? y
            : Math.min(height - 1, Math.max(0, y + offset));
          output[y * width + x] +=
            (input[yy * width + xx] * kernel[offset + radius]) / normalizer;
        }
      }
    return output;
  };
  numerator = convolve(convolve(numerator, true), false);
  support = convolve(convolve(support, true), false);
  const values = Float64Array.from(numerator, (value, i) =>
    support[i] > 1e-12 ? (value / support[i]) * scale : 0,
  );
  return { width, height, values, coverage: support };
}

/** Bilinear scalar interpolation with coverage fade. Empty distant regions remain transparent. */
export function heatmapPixels(
  surface: HeatmapSurface,
  range: [number, number],
  stops: RGB[],
  pixels = 640,
): Uint8ClampedArray {
  const size = Math.max(2, Math.min(1200, Math.round(pixels))),
    bytes = new Uint8ClampedArray(size * size * 4);
  const { width, height, values, coverage } = surface;
  const lookup = Array.from({ length: 1025 }, (_, i) =>
    gradientColor(stops, i / 1024),
  );
  for (let py = 0; py < size; py++) {
    const gy = Math.min(
      height - 1,
      Math.max(0, (1 - (py + 0.5) / size) * height - 0.5),
    );
    const y = Math.floor(gy),
      y1 = Math.min(height - 1, y + 1),
      fy = gy - y;
    for (let px = 0; px < size; px++) {
      const gx = Math.min(
        width - 1,
        Math.max(0, ((px + 0.5) / size) * width - 0.5),
      );
      const x = Math.floor(gx),
        x1 = Math.min(width - 1, x + 1),
        fx = gx - x;
      const indices = [
        y * width + x,
        y * width + x1,
        y1 * width + x,
        y1 * width + x1,
      ];
      const weights = [
        (1 - fx) * (1 - fy),
        fx * (1 - fy),
        (1 - fx) * fy,
        fx * fy,
      ];
      let support = 0,
        value = 0,
        validWeight = 0;
      for (let i = 0; i < 4; i++) {
        support += coverage[indices[i]] * weights[i];
        if (coverage[indices[i]] > 1e-12) {
          value += values[indices[i]] * weights[i];
          validWeight += weights[i];
        }
      }
      if (validWeight <= 0 || support <= 0.05) continue;
      value /= validWeight;
      const alpha = Math.min(1, Math.max(0, (support - 0.05) / 0.15));
      const t = Math.min(
        1,
        Math.max(0, (value - range[0]) / (range[1] - range[0])),
      );
      const color = lookup[Math.round(t * 1024)],
        offset = (py * size + px) * 4;
      // ImageData uses straight alpha; Swift's CGImage uses premultiplied alpha.
      bytes[offset] = color[0];
      bytes[offset + 1] = color[1];
      bytes[offset + 2] = color[2];
      bytes[offset + 3] = Math.round(alpha * 255);
    }
  }
  return bytes;
}
