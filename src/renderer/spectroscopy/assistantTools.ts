import { validateRGB } from "../scientific/heatmapSurface";
import {
  booleanValue,
  boundValue,
  enumValue,
  finiteNumber,
  knownKeys,
  toolObject,
  type WorkspaceToolCall,
} from "../scientific/workspaceTools";
import { defaultSettings, type SpectralSettings } from "./types";

export const SPECTRAL_TOOL_SPECIFICATION = `固定谱图工作区工具（只操作当前绑定谱，不访问任意文件）：
inspect_spectrum {}：读取真实原谱、单位、当前参数与实际完成结果，以及可叠加谱的真实ID/保存参数。
analyze_spectrum {}：实际计算当前草稿处理参数，更新图表/峰表并保存。
configure_spectrum {settings:{...}}：合并给定参数后实际处理、更新图表/峰表并保存；不能只建议参数而冒称已处理。
settings白名单：lower/upper（处理范围）、shift、frequencyScale；baseline=none|linear|rubberband|asls|shirley、lambda、asymmetry；smoothing=1..101奇数、polynomial=1..5且小于窗口；normalization=none|maximum|area|vector；minima:boolean；peakThreshold=0..1、peakDistance>=0、peakLimit=1..200；fit=none|gaussian|lorentzian|pseudoVoigt（固定50/50）；fitLower/fitUpper、integrationLower/integrationUpper；broadening>=0；signalMode=automatic|continuous|discrete；reverseX/showRaw/showBaseline/showPeaks:boolean；color="#RRGGBB"或colorRGB=[R,G,B]（三个0..255整数）。范围为有限数值或字符串，空字符串为自动。
compare_spectra {ids:[真实谱图ID],limit?:1..12}：每条使用各自保存的独立预处理，实际计算后叠加。默认上限6条，需同谱种、相同X/Y单位。当前谱不放入ids。
undo_processing {}：实际恢复上一次处理参数并重新计算保存，最多20次。
reset_spectrum {}：实际从原始谱恢复默认参数并保存。
单峰拟合需要7..20000个连续点。离散谱无原始FWHM，未展宽前不做连续平滑/基线/拟合。信号处理不等同于结构鉴定。`;

const RANGE_KEYS = [
  "lower",
  "upper",
  "fitLower",
  "fitUpper",
  "integrationLower",
  "integrationUpper",
] as const;
const NUMBER_KEYS = [
  "shift",
  "frequencyScale",
  "lambda",
  "asymmetry",
  "smoothing",
  "polynomial",
  "peakThreshold",
  "peakDistance",
  "peakLimit",
  "broadening",
] as const;
const BOOLEAN_KEYS = [
  "minima",
  "reverseX",
  "showRaw",
  "showBaseline",
  "showPeaks",
] as const;

export function mergeSpectralSettings(
  current: SpectralSettings,
  value: unknown,
): SpectralSettings {
  const patch = toolObject(value, "settings");
  if (!Object.keys(patch).length) throw new Error("请提供非空settings对象。");
  knownKeys(patch, [
    ...Object.keys(defaultSettings()),
    "colorRGB",
    "colorR",
    "colorG",
    "colorB",
  ]);
  const next = { ...current };
  for (const key of RANGE_KEYS)
    if (patch[key] !== undefined) next[key] = boundValue(patch[key], key);
  for (const key of NUMBER_KEYS)
    if (patch[key] !== undefined) next[key] = finiteNumber(patch[key], key);
  for (const key of BOOLEAN_KEYS)
    if (patch[key] !== undefined) next[key] = booleanValue(patch[key], key);
  if (patch.baseline !== undefined)
    next.baseline = enumValue(
      patch.baseline,
      ["none", "linear", "rubberband", "asls", "shirley"],
      "baseline",
    );
  if (patch.normalization !== undefined)
    next.normalization = enumValue(
      patch.normalization,
      ["none", "maximum", "area", "vector"],
      "normalization",
    );
  if (patch.fit !== undefined)
    next.fit = enumValue(
      patch.fit,
      ["none", "gaussian", "lorentzian", "pseudoVoigt"],
      "fit",
    );
  if (patch.signalMode !== undefined)
    next.signalMode = enumValue(
      patch.signalMode,
      ["automatic", "continuous", "discrete"],
      "signalMode",
    );
  if (patch.color !== undefined) {
    if (typeof patch.color !== "string" || !/^#[0-9a-f]{6}$/i.test(patch.color))
      throw new Error("color须为#RRGGBB。");
    next.color = patch.color;
  }
  const color = [1, 3, 5].map((at) =>
    parseInt(next.color.slice(at, at + 2), 16),
  );
  for (const [i, key] of ["colorR", "colorG", "colorB"].entries())
    if (patch[key] !== undefined) color[i] = finiteNumber(patch[key], key);
  const rgb =
    patch.colorRGB !== undefined
      ? validateRGB(patch.colorRGB)
      : validateRGB(color);
  next.color =
    "#" + rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("");
  return next;
}
export function prepareSpectralTool(
  current: SpectralSettings,
  call: WorkspaceToolCall,
):
  | { kind: "inspect" }
  | { kind: "undo" }
  | { kind: "reset" }
  | { kind: "settings"; settings: SpectralSettings }
  | { kind: "compare"; ids: string[]; maximum: number } {
  if (call.tool === "inspect_spectrum") {
    knownKeys(call.arguments, []);
    return { kind: "inspect" };
  }
  if (call.tool === "analyze_spectrum") {
    knownKeys(call.arguments, []);
    return { kind: "settings", settings: { ...current } };
  }
  if (call.tool === "configure_spectrum") {
    knownKeys(call.arguments, ["settings"]);
    return {
      kind: "settings",
      settings: mergeSpectralSettings(current, call.arguments.settings),
    };
  }
  if (call.tool === "compare_spectra") {
    knownKeys(call.arguments, ["ids", "limit"]);
    const ids = call.arguments.ids,
      maximum =
        call.arguments.limit === undefined
          ? 6
          : finiteNumber(call.arguments.limit, "limit");
    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== "string") ||
      new Set(ids).size !== ids.length ||
      !Number.isInteger(maximum) ||
      maximum < 1 ||
      maximum > 12 ||
      ids.length > maximum
    ) {
      throw new Error("请选择不重复的真实谱ID，叠加上限为1–12。");
    }
    return { kind: "compare", ids: ids as string[], maximum };
  }
  if (call.tool === "undo_processing") {
    knownKeys(call.arguments, []);
    return { kind: "undo" };
  }
  if (call.tool === "reset_spectrum") {
    knownKeys(call.arguments, []);
    return { kind: "reset" };
  }
  throw new Error(`未授权的谱图工具：${call.tool}`);
}
