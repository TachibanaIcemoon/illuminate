import type { PlotPoint, SourceRecord } from "../scientific/types";

export type SpectrumKind =
  | "infrared"
  | "raman"
  | "uvvis"
  | "nmr"
  | "mass"
  | "xrd"
  | "xps"
  | "generic";
export const spectrumKinds: Record<
  SpectrumKind,
  { title: string; axis: string; reverse: boolean }
> = {
  infrared: { title: "红外", axis: "波数 (cm⁻¹)", reverse: true },
  raman: { title: "拉曼", axis: "波数 (cm⁻¹)", reverse: false },
  uvvis: { title: "UV–Vis", axis: "波长 (nm)", reverse: false },
  nmr: { title: "NMR", axis: "化学位移 (ppm)", reverse: true },
  mass: { title: "质谱", axis: "m/z", reverse: false },
  xrd: { title: "XRD", axis: "2θ (°)", reverse: false },
  xps: { title: "XPS", axis: "结合能 (eV)", reverse: true },
  generic: { title: "通用", axis: "X", reverse: false },
};
export interface Spectrum {
  id: string;
  title: string;
  kind: SpectrumKind;
  xLabel: string;
  yLabel: string;
  points: PlotPoint[];
  sticks: boolean;
  metadata: Record<string, string>;
  notes: string[];
}
export type Baseline = "none" | "linear" | "rubberband" | "asls" | "shirley";
export type Normalization = "none" | "maximum" | "area" | "vector";
export type FitShape = "none" | "gaussian" | "lorentzian" | "pseudoVoigt";
export interface SpectralSettings {
  lower: string;
  upper: string;
  shift: number;
  frequencyScale: number;
  baseline: Baseline;
  lambda: number;
  asymmetry: number;
  smoothing: number;
  polynomial: number;
  normalization: Normalization;
  minima: boolean;
  peakThreshold: number;
  peakDistance: number;
  peakLimit: number;
  reverseX: boolean;
  showRaw: boolean;
  showBaseline: boolean;
  showPeaks: boolean;
  color: string;
  fit: FitShape;
  fitLower: string;
  fitUpper: string;
  integrationLower: string;
  integrationUpper: string;
  broadening: number;
  signalMode: "automatic" | "continuous" | "discrete";
}
export const defaultSettings = (
  kind: SpectrumKind = "generic",
): SpectralSettings => ({
  lower: "",
  upper: "",
  shift: 0,
  frequencyScale: 1,
  baseline: "none",
  lambda: 1e6,
  asymmetry: 0.01,
  smoothing: 1,
  polynomial: 2,
  normalization: "none",
  minima: false,
  peakThreshold: 0.05,
  peakDistance: 0,
  peakLimit: 40,
  reverseX: spectrumKinds[kind].reverse,
  showRaw: true,
  showBaseline: false,
  showPeaks: true,
  color: "#2563eb",
  fit: "none",
  fitLower: "",
  fitUpper: "",
  integrationLower: "",
  integrationUpper: "",
  broadening: 0,
  signalMode: "automatic",
});
export function settingsForSpectrum(spectrum: Spectrum): SpectralSettings {
  return {
    ...defaultSettings(spectrum.kind),
    minima: /透过率|反射率|transmittance|reflectance/i.test(spectrum.yLabel),
  };
}
export interface SpectralPeak extends PlotPoint {
  prominence: number;
  fwhm?: number;
}
export interface SpectralFit {
  shape: FitShape;
  amplitude: number;
  center: number;
  fwhm: number;
  offset: number;
  rSquared: number;
  converged: boolean;
  points: PlotPoint[];
}
export interface SpectralResult {
  raw: PlotPoint[];
  baseline: PlotPoint[];
  processed: PlotPoint[];
  peaks: SpectralPeak[];
  integral: number;
  integralRange: [number, number];
  fit?: SpectralFit;
  notes: string[];
  discrete: boolean;
  settings: SpectralSettings;
  normalizationDivisor: number;
}
export interface SpectralRecord extends SourceRecord {
  spectra: Spectrum[];
  spectrumIndex: number;
  settings: Record<string, SpectralSettings>;
}
export function inferKind(text: string): SpectrumKind {
  const s = text.toLowerCase();
  if (/raman|拉曼/.test(s)) return "raman";
  if (
    /infrared|ftir|ir spectrum|红外/.test(s) ||
    (/wavenumber/.test(s) && /transmittance/.test(s))
  )
    return "infrared";
  if (/nmr|ppm/.test(s)) return "nmr";
  if (/mass|m\/z/.test(s)) return "mass";
  if (/xps|binding energy/.test(s)) return "xps";
  if (/xrd|2theta|2θ/.test(s)) return "xrd";
  if (/uv|wavelength/.test(s)) return "uvvis";
  return "generic";
}
