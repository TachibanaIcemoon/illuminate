import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  deconvolveOverlappingPeaks,
  evaluatePeakProfile,
  evaluateSignalToNoiseLodLoq,
} from "../../../shared/scientific-engines/spectralDeconvolutionAls";
import {
  IsotopeAndDeconvPanel,
  exportDeconvolutionReportCsv,
} from "./IsotopeAndDeconvPanel";

describe("IsotopeAndDeconvPanel SSR workbench", () => {
  it("renders IsotopeAndDeconvPanel SSR workbench with SVG deconvolution plot, R² badge, LOD/LOQ metrics, and CSV export", () => {
    const html = renderToStaticMarkup(createElement(IsotopeAndDeconvPanel, {}));

    expect(html).toContain('data-testid="spectrum-isotope-deconv-panel"');
    expect(html).toContain("检出 2 个子峰");
    expect(html).toContain('data-testid="deconv-r2-badge"');
    expect(html).toContain('data-testid="deconv-svg-container"');
    expect(html).toContain("<svg");
    expect(html).toContain('data-testid="deconv-peaks-table"');
    expect(html).toContain("≥ LOQ 定量");

    const x = Array.from({ length: 101 }, (_, i) => 7.0 + i * 0.02);
    const y = x.map((t) =>
      evaluatePeakProfile(t, { center: 8.0, amplitude: 50, fwhm: 0.3, eta: 0.2 }),
    );
    const deconv = deconvolveOverlappingPeaks(x, y, { profile: "pseudo-voigt" });
    const snrResult = evaluateSignalToNoiseLodLoq({
      x,
      y: x.map((_, i) => (i % 2 === 0 ? 0.05 : -0.05)),
      calibrationSlope: 100,
      peaks: deconv.peaks,
    });
    const csv = exportDeconvolutionReportCsv({
      deconv,
      snrResult,
      xUnitLabel: "min",
      yUnitLabel: "mAU",
      concentrationUnit: "mM",
    });
    expect(csv).toContain("PeakIndex,Center (min),Amplitude (mAU)");
    expect(csv).toContain("LOD (mM),LOQ (mM),OverallRSquared");
  });
});
