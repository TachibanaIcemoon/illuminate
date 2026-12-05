import { extent, optionalBound } from "../scientific/math";
import { numberLabel, type PlotPoint } from "../scientific/types";
import type {
  SpectralFit,
  SpectralPeak,
  SpectralResult,
  SpectralSettings,
  Spectrum,
  FitShape,
} from "./types";

export function integrate(
  x: readonly number[],
  y: readonly number[],
  lower: number,
  upper: number,
): number {
  let sum = 0;
  for (let i = 1; i < x.length; i++) {
    const a = Math.max(lower, x[i - 1]),
      b = Math.min(upper, x[i]);
    if (b <= a) continue;
    const delta = x[i] - x[i - 1],
      ya = y[i - 1] + ((y[i] - y[i - 1]) * (a - x[i - 1])) / delta,
      yb = y[i - 1] + ((y[i] - y[i - 1]) * (b - x[i - 1])) / delta;
    sum += (ya / 2 + yb / 2) * (b - a);
  }
  return sum;
}
export function solve(
  matrix: readonly number[][],
  vector: readonly number[],
): number[] | undefined {
  const a = matrix.map((row) => [...row]),
    b = [...vector],
    n = b.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let k = i + 1; k < n; k++)
      if (Math.abs(a[k][i]) > Math.abs(a[pivot][i])) pivot = k;
    if (Math.abs(a[pivot][i]) <= 1e-14) return undefined;
    [a[i], a[pivot]] = [a[pivot], a[i]];
    [b[i], b[pivot]] = [b[pivot], b[i]];
    const d = a[i][i];
    for (let j = i; j < n; j++) a[i][j] /= d;
    b[i] /= d;
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const f = a[k][i];
        for (let j = i; j < n; j++) a[k][j] -= f * a[i][j];
        b[k] -= f * b[i];
      }
  }
  return b.every(Number.isFinite) ? b : undefined;
}
export function savitzkyGolay(
  x: readonly number[],
  y: readonly number[],
  window: number,
  order: number,
): number[] {
  if (window > x.length) throw new Error("平滑窗口不能大于选区点数。");
  return x.map((_, i) => {
    const start = Math.max(
        0,
        Math.min(x.length - window, i - Math.floor(window / 2)),
      ),
      end = start + window;
    const scale = Math.max(
      Math.abs(x[start] - x[i]),
      Math.abs(x[end - 1] - x[i]),
    );
    const a = Array.from({ length: order + 1 }, () =>
        new Array<number>(order + 1).fill(0),
      ),
      b = new Array<number>(order + 1).fill(0);
    for (let j = start; j < end; j++) {
      const v = (x[j] - x[i]) / scale,
        powers = Array.from({ length: order * 2 + 1 }, (_, k) => v ** k);
      for (let k = 0; k <= order; k++) {
        b[k] += powers[k] * y[j];
        for (let l = 0; l <= order; l++) a[k][l] += powers[k + l];
      }
    }
    const result = solve(a, b);
    if (!result) throw new Error("平滑拟合矩阵奇异，请减少多项式阶数。");
    return result[0];
  });
}
function asls(y: number[], lambda: number, asymmetry: number): number[] {
  const n = y.length;
  let weights = new Array<number>(n).fill(1),
    baseline = [...y];
  for (let iteration = 0; iteration < 20; iteration++) {
    const diagonal = [...weights],
      off1 = new Array<number>(n).fill(0),
      off2 = [...off1];
    for (let i = 0; i < n - 2; i++) {
      diagonal[i] += lambda;
      diagonal[i + 1] += 4 * lambda;
      diagonal[i + 2] += lambda;
      off1[i + 1] -= 2 * lambda;
      off1[i + 2] -= 2 * lambda;
      off2[i + 2] += lambda;
    }
    const l0 = new Array<number>(n).fill(0),
      l1 = [...l0],
      l2 = [...l0],
      rhs = [...l0];
    for (let i = 0; i < n; i++) {
      if (i >= 2) l2[i] = off2[i] / l0[i - 2];
      if (i >= 1)
        l1[i] = (off1[i] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
      const d = diagonal[i] - l1[i] ** 2 - l2[i] ** 2;
      if (d <= 0 || !Number.isFinite(d))
        throw new Error("AsLS矩阵无法稳定求解，请降低lambda。");
      l0[i] = Math.sqrt(d);
      rhs[i] =
        (weights[i] * y[i] -
          (i ? l1[i] * rhs[i - 1] : 0) -
          (i > 1 ? l2[i] * rhs[i - 2] : 0)) /
        l0[i];
    }
    for (let i = n - 1; i >= 0; i--)
      baseline[i] =
        (rhs[i] -
          (i + 1 < n ? l1[i + 1] * baseline[i + 1] : 0) -
          (i + 2 < n ? l2[i + 2] * baseline[i + 2] : 0)) /
        l0[i];
    const next = y.map((value, i) =>
      value > baseline[i] ? asymmetry : 1 - asymmetry,
    );
    if (next.every((value, i) => value === weights[i])) break;
    weights = next;
  }
  return baseline;
}
function baselineFor(
  x: number[],
  y: number[],
  settings: SpectralSettings,
): number[] {
  const n = y.length;
  if (settings.baseline === "none") return new Array<number>(n).fill(0);
  if (n < 3 || x[n - 1] <= x[0])
    throw new Error("基线校正至少需要3个不同X坐标。");
  if (settings.baseline === "asls")
    return asls(y, settings.lambda, settings.asymmetry);
  if (settings.baseline === "shirley") {
    let baseline = x.map(
      (value) =>
        y[0] + ((y[n - 1] - y[0]) * (value - x[0])) / (x[n - 1] - x[0]),
    );
    const magnitude = Math.max(1, ...extent(y.map(Math.abs)));
    for (let iteration = 0; iteration < 100; iteration++) {
      const tail = new Array<number>(n).fill(0);
      for (let i = n - 2; i >= 0; i--)
        tail[i] =
          tail[i + 1] +
          ((Math.max(0, y[i] - baseline[i]) +
            Math.max(0, y[i + 1] - baseline[i + 1])) /
            2) *
            (x[i + 1] - x[i]);
      if (tail[0] <= 1e-15) return baseline;
      const next = tail.map(
        (value) => y[n - 1] + ((y[0] - y[n - 1]) * value) / tail[0],
      );
      let difference = 0;
      for (let i = 0; i < n; i++)
        difference = Math.max(difference, Math.abs(next[i] - baseline[i]));
      baseline = next;
      if (difference < 1e-8 * magnitude) break;
    }
    return baseline;
  }
  let anchors = [0, n - 1];
  if (settings.baseline === "rubberband") {
    anchors = [];
    for (let i = 0; i < n; i++) {
      while (anchors.length >= 2) {
        const a = anchors.at(-2)!,
          b = anchors.at(-1)!;
        if ((x[b] - x[a]) * (y[i] - y[a]) - (y[b] - y[a]) * (x[i] - x[a]) > 0)
          break;
        anchors.pop();
      }
      anchors.push(i);
    }
  }
  const baseline = new Array<number>(n).fill(0);
  for (let pair = 1; pair < anchors.length; pair++) {
    const a = anchors[pair - 1],
      z = anchors[pair];
    for (let i = a; i <= z; i++)
      baseline[i] = y[a] + ((y[z] - y[a]) * (x[i] - x[a])) / (x[z] - x[a]);
  }
  return baseline;
}
export function findPeaks(
  x: number[],
  input: number[],
  settings: SpectralSettings,
): SpectralPeak[] {
  if (x.length < 3) return [];
  const y = input.map((value) => (settings.minima ? -value : value)),
    range = extent(y),
    threshold = settings.peakThreshold * (range[1] - range[0]),
    peaks: SpectralPeak[] = [];
  let i = 1;
  while (i < y.length - 1) {
    if (y[i] <= y[i - 1]) {
      i++;
      continue;
    }
    const start = i;
    while (i + 1 < y.length && y[i + 1] === y[start]) i++;
    if (i >= y.length - 1 || y[i] <= y[i + 1]) {
      i++;
      continue;
    }
    const center = Math.floor((start + i) / 2);
    let left = start - 1,
      right = i + 1;
    while (left > 0 && y[left - 1] <= y[left]) left--;
    while (right + 1 < y.length && y[right + 1] <= y[right]) right++;
    const base = Math.max(y[left], y[right]),
      prominence = y[center] - base;
    if (prominence > 0 && prominence >= threshold) {
      const half = base + prominence / 2;
      let l = start,
        r = i,
        fwhm: number | undefined;
      while (l > left && y[l] > half) l--;
      while (r < right && y[r] > half) r++;
      if (y[l] <= half && y[r] <= half && l < center && r > center) {
        const xl =
          x[l] + ((x[l + 1] - x[l]) * (half - y[l])) / (y[l + 1] - y[l]);
        const xr =
          x[r - 1] +
          ((x[r] - x[r - 1]) * (half - y[r - 1])) / (y[r] - y[r - 1]);
        fwhm = xr - xl;
      }
      peaks.push({ x: x[center], y: input[center], prominence, fwhm });
    }
    i++;
  }
  const selected: SpectralPeak[] = [];
  for (const peak of peaks.sort((a, b) => b.prominence - a.prominence)) {
    if (
      selected.every(
        (value) => Math.abs(value.x - peak.x) >= settings.peakDistance,
      )
    )
      selected.push(peak);
    if (selected.length >= settings.peakLimit) break;
  }
  return selected.sort((a, b) => a.x - b.x);
}
export function profile(x: number, p: number[], shape: FitShape): number {
  const z = (x - p[1]) / p[2],
    g = Math.exp(-4 * Math.log(2) * z * z),
    l = 1 / (1 + 4 * z * z);
  return (
    p[3] +
    p[0] *
      (shape === "gaussian"
        ? g
        : shape === "lorentzian"
          ? l
          : 0.5 * g + 0.5 * l)
  );
}
export function fitPeak(
  points: PlotPoint[],
  settings: SpectralSettings,
): SpectralFit {
  const lower = optionalBound(settings.fitLower),
    upper = optionalBound(settings.fitUpper);
  if (lower !== undefined && upper !== undefined && lower >= upper)
    throw new Error("拟合起点须小于终点。");
  const selected = points.filter(
    (point) =>
      (lower === undefined || point.x >= lower) &&
      (upper === undefined || point.x <= upper),
  );
  if (selected.length < 7 || selected.length > 20_000)
    throw new Error("单峰拟合需要7–20000个选区点，请调整区间。");
  const a = selected[0].x,
    span = selected.at(-1)!.x - a,
    range = extent(selected.map((point) => point.y)),
    y0 = range[0],
    scale = range[1] - y0;
  if (
    span <= 0 ||
    !Number.isFinite(span) ||
    scale <= 1e-12 * Math.max(1, Math.abs(y0))
  )
    throw new Error("拟合范围无效或信号为常量。");
  const x = selected.map((point) => (point.x - a) / span),
    y = selected.map((point) => (point.y - y0) / scale);
  let extreme = 0;
  y.forEach((value, i) => {
    if (settings.minima ? value < y[extreme] : value > y[extreme]) extreme = i;
  });
  let p = [settings.minima ? -1 : 1, x[extreme], 0.15, settings.minima ? 1 : 0],
    damping = 1e-3,
    converged = false;
  const error = (p: number[]) =>
    x.reduce(
      (sum, value, i) => sum + (y[i] - profile(value, p, settings.fit)) ** 2,
      0,
    );
  let loss = error(p);
  for (let iteration = 0; iteration < 180; iteration++) {
    const normal = Array.from({ length: 4 }, () => [0, 0, 0, 0]),
      rhs = [0, 0, 0, 0];
    for (let i = 0; i < x.length; i++) {
      const predicted = profile(x[i], p, settings.fit),
        residual = y[i] - predicted;
      const jacobian = p.map((value, k) => {
        const q = [...p],
          step = 1e-5 * Math.max(1, Math.abs(value));
        q[k] += step;
        return (profile(x[i], q, settings.fit) - predicted) / step;
      });
      for (let k = 0; k < 4; k++) {
        rhs[k] += jacobian[k] * residual;
        for (let l = 0; l < 4; l++) normal[k][l] += jacobian[k] * jacobian[l];
      }
    }
    for (let k = 0; k < 4; k++)
      normal[k][k] += damping * Math.max(1, normal[k][k]);
    const step = solve(normal, rhs);
    if (!step) {
      damping *= 10;
      continue;
    }
    const q = p.map((value, i) => value + step[i]);
    q[1] = Math.min(1, Math.max(0, q[1]));
    q[2] = Math.min(2, Math.max(1e-6, q[2]));
    q[0] = settings.minima ? Math.min(0, q[0]) : Math.max(0, q[0]);
    const next = error(q);
    if (next <= loss) {
      const change = Math.abs(loss - next);
      p = q;
      loss = next;
      damping = Math.max(1e-12, damping / 3);
      if (change <= 1e-10 * Math.max(1, loss)) {
        converged = true;
        break;
      }
    } else damping *= 5;
  }
  const mean = y.reduce((sum, value) => sum + value, 0) / y.length,
    tss = y.reduce((sum, value) => sum + (value - mean) ** 2, 0),
    physical = [p[0] * scale, a + p[1] * span, p[2] * span, y0 + p[3] * scale];
  if (!physical.every(Number.isFinite) || !Number.isFinite(loss))
    throw new Error("拟合未得到有限参数。");
  return {
    shape: settings.fit,
    amplitude: physical[0],
    center: physical[1],
    fwhm: physical[2],
    offset: physical[3],
    rSquared: tss > 0 ? 1 - loss / tss : 0,
    converged,
    points: Array.from({ length: 800 }, (_, i) => {
      const x = a + (i * span) / 799;
      return { x, y: profile(x, physical, settings.fit) };
    }),
  };
}
export function analyzeSpectrum(
  spectrum: Spectrum,
  s: SpectralSettings,
): SpectralResult {
  if (
    !spectrum.points.length ||
    spectrum.points.length > 500_000 ||
    spectrum.points.some(
      (point) => !Number.isFinite(point.x) || !Number.isFinite(point.y),
    )
  ) {
    throw new Error("谱图为空、数值无效或超过50万个点。");
  }
  const validCalibration =
    Number.isFinite(s.shift) &&
    Number.isFinite(s.frequencyScale) &&
    s.frequencyScale >= 0.01 &&
    s.frequencyScale <= 100;
  const validSmoothing =
    Number.isInteger(s.smoothing) &&
    s.smoothing >= 1 &&
    s.smoothing <= 101 &&
    s.smoothing % 2 === 1 &&
    Number.isInteger(s.polynomial) &&
    s.polynomial >= 1 &&
    s.polynomial <= 5 &&
    (s.smoothing === 1 || s.smoothing > s.polynomial);
  const validBaseline =
    Number.isFinite(s.lambda) &&
    s.lambda >= 1 &&
    s.lambda <= 1e12 &&
    Number.isFinite(s.asymmetry) &&
    s.asymmetry >= 0.0001 &&
    s.asymmetry <= 0.5;
  const validPeaks =
    Number.isFinite(s.peakThreshold) &&
    s.peakThreshold >= 0 &&
    s.peakThreshold <= 1 &&
    Number.isFinite(s.peakDistance) &&
    s.peakDistance >= 0 &&
    Number.isInteger(s.peakLimit) &&
    s.peakLimit >= 1 &&
    s.peakLimit <= 200;
  const validEnums =
    ["none", "linear", "rubberband", "asls", "shirley"].includes(s.baseline) &&
    ["none", "maximum", "area", "vector"].includes(s.normalization) &&
    ["none", "gaussian", "lorentzian", "pseudoVoigt"].includes(s.fit) &&
    ["automatic", "continuous", "discrete"].includes(s.signalMode) &&
    /^#[0-9a-f]{6}$/i.test(s.color);
  if (
    !validCalibration ||
    !validSmoothing ||
    !validBaseline ||
    !validPeaks ||
    !validEnums ||
    !Number.isFinite(s.broadening) ||
    s.broadening < 0
  ) {
    throw new Error("谱图参数无效；平滑窗口须为1–101的奇数且大于多项式阶数。");
  }
  const lower = optionalBound(s.lower),
    upper = optionalBound(s.upper);
  if (lower !== undefined && upper !== undefined && lower >= upper)
    throw new Error("范围起点须小于终点。");
  let points = spectrum.points
    .map((point) => ({ x: point.x * s.frequencyScale + s.shift, y: point.y }))
    .sort((a, b) => a.x - b.x)
    .filter(
      (point) =>
        (lower === undefined || point.x >= lower) &&
        (upper === undefined || point.x <= upper),
    );
  if (!points.length) throw new Error("当前范围没有谱图点。");
  const merged: PlotPoint[] = [];
  let count = 0;
  for (const point of points) {
    const previous = merged.at(-1);
    if (previous?.x === point.x) {
      count++;
      previous.y =
        spectrum.kind === "mass"
          ? previous.y + point.y
          : previous.y + (point.y - previous.y) / count;
    } else {
      merged.push({ ...point });
      count = 1;
    }
  }
  const notes = [...spectrum.notes];
  if (merged.length !== points.length)
    notes.push(
      spectrum.kind === "mass" ? "相同m/z强度求和。" : "重复X强度取均值。",
    );
  points = merged;
  const inputDiscrete =
    s.signalMode === "automatic"
      ? spectrum.sticks
      : s.signalMode === "discrete";
  if (
    inputDiscrete &&
    s.broadening === 0 &&
    (s.baseline !== "none" || s.smoothing > 1)
  )
    throw new Error(
      "离散谱线不做连续基线/平滑。可归一化、筛峰，或设置展宽后处理。",
    );
  if (inputDiscrete && s.broadening > 0) {
    if (merged.length > 10_000)
      throw new Error("展宽最多支持10000条离散谱线。");
    const start = merged[0].x - 3 * s.broadening,
      end = merged.at(-1)!.x + 3 * s.broadening;
    if (!Number.isFinite(end - start)) throw new Error("展宽范围过大。");
    points = Array.from({ length: 4096 }, (_, i) => {
      const x = start + (i * (end - start)) / 4095;
      return {
        x,
        y: merged.reduce(
          (sum, point) =>
            sum +
            point.y *
              Math.exp(-4 * Math.log(2) * ((x - point.x) / s.broadening) ** 2),
          0,
        ),
      };
    });
    notes.push(
      `离散谱线按Gaussian展宽，FWHM=${s.broadening}，使用峰高权重；不是仪器实测峰宽。`,
    );
  }
  const x = points.map((point) => point.x),
    raw = points.map((point) => point.y);
  const range = extent(raw);
  if (
    !x.every(Number.isFinite) ||
    !raw.every(Number.isFinite) ||
    !Number.isFinite(range[1] - range[0]) ||
    !Number.isFinite(x.at(-1)! - x[0])
  )
    throw new Error("谱图动态范围超出计算能力。");
  const sign = s.minima ? -1 : 1,
    baseline = baselineFor(
      x,
      raw.map((value) => sign * value),
      s,
    ).map((value) => sign * value);
  let corrected = raw.map((value, i) => value - baseline[i]);
  if (s.smoothing > 1)
    corrected = savitzkyGolay(x, corrected, s.smoothing, s.polynomial);
  const discrete = inputDiscrete && s.broadening === 0;
  let divisor = 1;
  if (s.normalization === "maximum")
    divisor = extent(corrected.map(Math.abs))[1];
  else if (s.normalization === "area")
    divisor = discrete
      ? corrected.reduce((sum, value) => sum + Math.abs(value), 0)
      : integrate(x, corrected.map(Math.abs), x[0], x.at(-1)!);
  else if (s.normalization === "vector") {
    const scale = extent(corrected.map(Math.abs))[1];
    divisor =
      scale === 0
        ? 0
        : scale *
          Math.sqrt(
            corrected.reduce((sum, value) => sum + (value / scale) ** 2, 0),
          );
  }
  if (s.normalization !== "none") {
    if (divisor <= 0 || !Number.isFinite(divisor))
      throw new Error("零信号或数值溢出，不能归一化。");
    corrected = corrected.map((value) => value / divisor);
  }
  if (!corrected.every(Number.isFinite) || !baseline.every(Number.isFinite))
    throw new Error("处理结果超出有限数值范围。");
  const processed = x.map((value, i) => ({ x: value, y: corrected[i] }));
  let peaks: SpectralPeak[];
  if (discrete) {
    const oriented = corrected.map((value) => (s.minima ? -value : value)),
      maximum = extent(oriented)[1],
      selected: SpectralPeak[] = [];
    for (const i of x
      .map((_, i) => i)
      .sort((a, b) => oriented[b] - oriented[a])) {
      if (
        oriented[i] > 0 &&
        oriented[i] >= maximum * s.peakThreshold &&
        selected.every((peak) => Math.abs(peak.x - x[i]) >= s.peakDistance)
      )
        selected.push({ x: x[i], y: corrected[i], prominence: oriented[i] });
      if (selected.length >= s.peakLimit) break;
    }
    peaks = selected.sort((a, b) => a.x - b.x);
    notes.push(
      "离散谱：按强度阈值筛峰、选区强度求和；未经展宽的谱线不定义FWHM。",
    );
  } else peaks = findPeaks(x, corrected, s);
  const il = optionalBound(s.integrationLower) ?? x[0],
    iu = optionalBound(s.integrationUpper) ?? x.at(-1)!;
  if (il > iu || il < x[0] || iu > x.at(-1)!)
    throw new Error("积分范围须在当前谱图范围内。");
  const integral = discrete
    ? x.reduce(
        (sum, value, i) =>
          sum + (value >= il && value <= iu ? corrected[i] : 0),
        0,
      )
    : integrate(x, corrected, il, iu);
  if (!Number.isFinite(integral))
    throw new Error("积分溢出，请缩小范围或先归一化。");
  if (discrete && s.fit !== "none")
    throw new Error("离散谱线没有可拟合峰宽；请提供连续谱或先设置展宽。");
  return {
    raw: points,
    baseline: x.map((value, i) => ({ x: value, y: baseline[i] })),
    processed,
    peaks,
    integral,
    normalizationDivisor: divisor,
    integralRange: [il, iu],
    fit: s.fit === "none" ? undefined : fitPeak(processed, s),
    notes,
    discrete,
    settings: { ...s },
  };
}
export const processedCSV = (result: SpectralResult): string =>
  "x,raw_y,baseline_y,processed_y\r\n" +
  result.processed
    .map(
      (point, i) =>
        `${point.x},${result.raw[i].y},${result.baseline[i].y},${point.y}`,
    )
    .join("\r\n") +
  "\r\n";
export const peaksCSV = (result: SpectralResult): string =>
  "x,y,local_prominence,fwhm\r\n" +
  result.peaks
    .map((peak) => `${peak.x},${peak.y},${peak.prominence},${peak.fwhm ?? ""}`)
    .join("\r\n") +
  "\r\n";
export function spectralSummary(result: SpectralResult): string {
  const s = result.settings,
    fit = result.fit;
  return (
    `实际计算：${result.processed.length}点；基线=${s.baseline}，平滑窗口=${s.smoothing}，归一化=${s.normalization}；${result.peaks.length}个局部峰。\n积分范围=${result.integralRange.map(numberLabel).join("…")}，${result.discrete ? "谱线强度和" : "带符号梯形积分"}=${numberLabel(result.integral)}。\n` +
    (fit
      ? `单峰${fit.shape}拟合：中心${numberLabel(fit.center)}，FWHM=${numberLabel(fit.fwhm)}，振幅${numberLabel(fit.amplitude)}，常数项${numberLabel(fit.offset)}，R²=${numberLabel(fit.rSquared)}；${fit.converged ? "已收敛" : "达到迭代上限，请检查"}。\n`
      : "") +
    peaksCSV(result) +
    result.notes.join("\n") +
    "\n信号处理不等同于化合物鉴定或参考谱库匹配。"
  );
}
