import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { identifyFulmerNmrImpurities } from "../../../shared/scientific-engines/spectroscopy/nmrFulmerResidualImpurity";
import { computeQnmrInternalStandardAssay } from "../../../shared/scientific-engines/spectroscopy/qnmrInternalStandardAssay";
import {
  assignVibrationalPeaks,
  auditObservedIsotopicShift,
  predictPresetIsotopicShift,
} from "../../../shared/scientific-engines/spectroscopy/ftirVibrationalHookeAssigner";
import {
  analyzeAnisotropicGTensor,
  analyzeSingleLineCwEprSpectrum,
  matchSpinTrapHyperfine,
  simulateFirstDerivativeEprSpectrum,
} from "../../../shared/scientific-engines/spectroscopy/eprSpinTrapGValue";
import {
  analyzeSternVolmerQuenching,
  computeBiExponentialLifetimeMetrics,
  fitMonoExponentialTcspcTail,
} from "../../../shared/scientific-engines/spectroscopy/plSternVolmerTcspcDecay";
import {
  MolecularSpectroscopyAssayPanel,
  buildCwEprDerivativeSvg,
  buildFtirHookeSvg,
  buildFulmerNmrSvg,
  buildQnmrRelaxationRecoverySvg,
  buildSternVolmerAndTcspcSvg,
  parseCwEprSweepText,
  parseFulmer13CPeaksText,
  parseFulmer1HPeaksText,
  parseObservedVibrationalPeaksText,
  parseQnmrReporterSignalsText,
  parseSternVolmerPointsText,
  parseTcspcTraceText,
} from "./MolecularSpectroscopyAssayPanel";

describe("MolecularSpectroscopyAssayPanel SSR & Spectroscopy Assay Engines", () => {
  it("1. renders Sub-tab 1 (Fulmer 2010 NMR Trace Impurity Matcher) in Liquid Glass style with 5 solvents, SVG data-URI img, and zero <kbd> or raw <svg>", () => {
    const html = renderToStaticMarkup(
      createElement(MolecularSpectroscopyAssayPanel, {
        activeSampleName: "DFF-Column-Frac-4",
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="molecular-spectroscopy-assay-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain("Sample: DFF-Column-Frac-4");
    expect(html).toContain('data-testid="subtab-fulmer-nmr"');

    // All 5 sub-tab navigation pills present
    expect(html).toContain('data-testid="mol-spec-tab-fulmer-nmr"');
    expect(html).toContain('data-testid="mol-spec-tab-qnmr-assay"');
    expect(html).toContain('data-testid="mol-spec-tab-ftir-hooke"');
    expect(html).toContain('data-testid="mol-spec-tab-epr-spintrap"');
    expect(html).toContain('data-testid="mol-spec-tab-pl-tcspc"');

    // All 5 Fulmer deuterated solvents available
    for (const solvent of ["CDCl3", "DMSO-d6", "CD3CN", "CD3OD", "D2O"]) {
      expect(html).toContain(`value="${solvent}"`);
    }

    // Identified trace impurities from default CDCl3 preset
    expect(html).toContain("Ethyl acetate");
    expect(html).toContain("Dichloromethane");
    expect(html).toContain("Water");
    expect(html).toContain('data-testid="fulmer-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');

    // Security & UI compliance: zero <kbd> and zero inline <svg>
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("2. renders Sub-tab 2 (Quantitative Internal-Standard qNMR & 5·T1 Relaxation Bias) via SSR with CRM standards and Ernst recovery SVG img", () => {
    const html = renderToStaticMarkup(
      createElement(MolecularSpectroscopyAssayPanel, {
        initialTab: "qnmr-assay",
      }),
    );

    expect(html).toContain('data-testid="subtab-qnmr-assay"');
    expect(html).toContain("1,3,5-Trimethoxybenzene");
    expect(html).toContain("Maleic acid");
    expect(html).toContain("Dibromomethane");
    expect(html).toContain('data-testid="qnmr-kpi-purity"');
    expect(html).toContain('data-testid="qnmr-kpi-5t1-status"');
    expect(html).toContain("PASS (≥ 5·T1)");
    expect(html).toContain("crm_grade");
    expect(html).toContain('data-testid="qnmr-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("3. renders Sub-tab 3 (FTIR Vibrational Band Assigner & Hooke Isotopic Shift Predictor) via SSR with 16O->18O / 12C->13C / H->D presets", () => {
    const html = renderToStaticMarkup(
      createElement(MolecularSpectroscopyAssayPanel, {
        initialTab: "ftir-hooke",
      }),
    );

    expect(html).toContain('data-testid="subtab-ftir-hooke"');
    expect(html).toContain("16O-&gt;18O");
    expect(html).toContain("12C-&gt;13C");
    expect(html).toContain("H-&gt;D");
    expect(html).toContain("Aldehyde C=O");
    expect(html).toContain("Furan");
    expect(html).toContain("pure-localized-mode");
    expect(html).toContain("mdyn/Å");
    expect(html).toContain('data-testid="ftir-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("4. renders Sub-tab 4 (CW-EPR g-Factor & DMPO / TEMP Radical Spin-Trap Matcher) via SSR with quartet 1:2:2:1 match and derivative SVG img", () => {
    const html = renderToStaticMarkup(
      createElement(MolecularSpectroscopyAssayPanel, {
        initialTab: "epr-spintrap",
      }),
    );

    expect(html).toContain('data-testid="subtab-epr-spintrap"');
    expect(html).toContain('data-testid="epr-kpi-gvalue"');
    expect(html).toContain("O-vacancy");
    expect(html).toContain("DMPO-OH");
    expect(html).toContain("1:2:2:1");
    expect(html).toContain("X-band");
    expect(html).toContain('data-testid="epr-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("5. renders Sub-tab 5 (PL Stern-Volmer Quenching & Bi-Exponential TCSPC) via SSR and supports collapsed Liquid Glass card mode", () => {
    const html = renderToStaticMarkup(
      createElement(MolecularSpectroscopyAssayPanel, {
        initialTab: "pl-tcspc",
      }),
    );

    expect(html).toContain('data-testid="subtab-pl-tcspc"');
    expect(html).toContain("dynamic_collisional");
    expect(html).toContain('data-testid="pl-kpi-ksv"');
    expect(html).toContain('data-testid="pl-kpi-kq"');
    expect(html).toContain('data-testid="pl-kpi-tau-avg"');
    expect(html).toContain("TCSPC Tail Fit");
    expect(html).toContain('data-testid="pl-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");

    // Zero-prop JSX mount (matches SpectrumUnifiedWorkspace mounting signature) + collapsed mode
    const zeroPropHtml = renderToStaticMarkup(<MolecularSpectroscopyAssayPanel />);
    expect(zeroPropHtml).toContain('data-testid="molecular-spectroscopy-assay-panel"');

    // Collapsed mode hides sub-tab body while showing Expand button
    const collapsedHtml = renderToStaticMarkup(
      <MolecularSpectroscopyAssayPanel defaultCollapsed />,
    );
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).not.toContain('data-testid="subtab-fulmer-nmr"');
    expect(collapsedHtml).not.toContain("<kbd");
  });

  it("6. executes Fulmer multi-solvent CSV/TSV parsing & qNMR 5·T1 Bloch saturation bias calculations deterministically", () => {
    const peaks1H = parseFulmer1HPeaksText(
      "7.95\ts\t0.20\tDMF CHO\n2.89\ts\t0.60\tDMF Me-a\n2.73\ts\t0.60\tDMF Me-b\n2.50\tquint\t0.15\tDMSO lock",
    );
    const peaks13C = parseFulmer13CPeaksText("162.29, CH, CHO\n39.52, CH3, lock\n35.75, CH3\n30.76, CH3");
    expect(peaks1H).toHaveLength(4);
    expect(peaks13C).toHaveLength(4);

    const dmsoReport = identifyFulmerNmrImpurities({
      solvent: "DMSO-d6",
      peaks1H,
      peaks13C,
      analyteMolecularWeight: 200.0,
    });
    expect(dmsoReport.primaryAssignedImpurities[0]?.impurityId).toBe("DMF");
    expect(dmsoReport.primaryAssignedImpurities[0]?.corroboratedByBothNuclei).toBe(true);
    expect(dmsoReport.primaryAssignedImpurities[0]?.estimatedMolarEquivalents).toBeCloseTo(0.2, 4);
    expect(buildFulmerNmrSvg(peaks1H, dmsoReport)).toContain("DMF");

    // Fast-scan qNMR with neat liquid dibromomethane (T1 = 5.2 s) and short recycle (d1+aq = 5.0 s < 26.0 s)
    const signals = parseQnmrReporterSignalsText(
      "Furan-H, 2, 1.720, 7.22, 2.4\nCOOCH3, 6, 5.160, 3.93, 2.4",
    );
    expect(signals).toHaveLength(2);

    const qnmrFast = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "dibromomethane",
        volumeUl: 7.0,
        integral: 2.0,
        t1Seconds: 5.2,
      },
      analyte: {
        name: "FDCA-Me2",
        molecularWeightGPerMol: 184.15,
        limitingSubstrateMmol: 0.5,
        aliquotFraction: 0.2,
        signals,
      },
      acquisition: {
        relaxationDelayD1Seconds: 2.0,
        acquisitionTimeAqSeconds: 3.0,
        pulseFlipAngleDeg: 90,
        solvent: "CDCl3",
      },
    });

    expect(qnmrFast.recycleDelayAudit.passes5T1Rule).toBe(false);
    expect(qnmrFast.warningDetails.some((w) => w.code === "recycle_delay_below_5t1")).toBe(true);
    // Since T1_std (5.2 s) > T1_analyte (2.4 s), standard is more saturated -> uncorrected yield overestimates true T1-corrected yield
    expect(qnmrFast.molarYieldPercent).toBeDefined();
    expect(qnmrFast.t1CorrectedMolarYieldPercent).toBeDefined();
    expect(qnmrFast.t1CorrectedMolarYieldPercent!).toBeLessThan(qnmrFast.molarYieldPercent!);
    expect(buildQnmrRelaxationRecoverySvg(qnmrFast)).toContain("5·T1 (26.0 s)");
  });

  it("7. executes FTIR band assignment, Hooke 16O->18O / 12C->13C / H->D shifts, and CW-EPR spin-trap & anisotropic g-tensor physics accurately", () => {
    const irPeaks = parseObservedVibrationalPeaksText(
      "3132, medium, sharp\n2822, medium, doublet\n2724, medium, doublet\n1688, strong, sharp\n1518, medium, sharp",
    );
    const assigned = assignVibrationalPeaks(irPeaks, { technique: "ftir" });
    expect(assigned.unassignedWavenumbersCm1).toHaveLength(0);
    expect(assigned.detectedFamilies).toContain("C=O");
    expect(assigned.detectedFamilies).toContain("furan-ring");

    const shift18O = predictPresetIsotopicShift(1688, ["12C", "16O"], "16O->18O");
    expect(shift18O.shiftDirection).toBe("red-shift");
    expect(shift18O.shiftCm1).toBeCloseTo(-40.6, 0);

    const shift13C = predictPresetIsotopicShift(2072, ["12C", "16O"], "12C->13C");
    expect(shift13C.shiftCm1).toBeCloseTo(-46.1, 0);

    const shiftHD = predictPresetIsotopicShift(3355, ["16O", "1H"], "H->D");
    expect(shiftHD.predictedWavenumberCm1).toBeCloseTo(2442.47, 1);

    const audit = auditObservedIsotopicShift({
      referenceWavenumberCm1: 1688,
      observedSubstitutedWavenumberCm1: 1647.5,
      referenceBond: ["12C", "16O"],
      substitutedBond: ["12C", "18O"],
    });
    expect(audit.consistentWithDiatomicHooke).toBe(true);
    expect(audit.couplingAssessment).toBe("pure-localized-mode");
    expect(buildFtirHookeSvg(assigned, shift18O)).toContain("ν_iso 1647.2 (-40.8)");

    // CW-EPR spin traps & anisotropic Känzig-Cohen / Jahn-Teller tensors
    const temp1O2 = matchSpinTrapHyperfine({ aN: 17.0, aH: 0, unit: "G" });
    expect(temp1O2.matchedAdduct).toBe("TEMP-1O2");
    expect(temp1O2.stickPattern.intensityRatioPattern).toBe("1:1:1");

    const dmpoCh3 = matchSpinTrapHyperfine({ aN: 1.64, aH: 2.34, unit: "auto" });
    expect(dmpoCh3.resolvedUnit).toBe("mT");
    expect(dmpoCh3.matchedAdduct).toBe("DMPO-CH3");
    expect(dmpoCh3.stickPattern.intensityRatioPattern).toBe("1:1:1:1:1:1");

    const o2Tensor = analyzeAnisotropicGTensor({ gx: 2.003, gy: 2.009, gz: 2.026 });
    expect(o2Tensor.species).toBe("O2.-");
    expect(o2Tensor.superoxideKanzigCohen?.inferredSurfaceCationSite).toContain("M4+");

    const cu2Tensor = analyzeAnisotropicGTensor({ gParallel: 2.28, gPerpendicular: 2.06 });
    expect(cu2Tensor.species).toBe("Cu2+");
    expect(cu2Tensor.cu2JahnTeller?.negligibleExchangeCoupling).toBe(true);

    // Simulated single-line EPR sweep -> CSV roundtrip -> zero-crossing extraction
    const singleSim = simulateFirstDerivativeEprSpectrum({
      g: 2.003,
      frequencyGHz: 9.85,
      linewidthMt: 0.2,
      numPoints: 121,
    });
    const csvSweep = singleSim.fieldMt
      .map((b, idx) => `${b.toFixed(5)}, ${singleSim.dYdB[idx]!.toFixed(6)}`)
      .join("\n");
    const parsedSweep = parseCwEprSweepText(csvSweep);
    expect(parsedSweep).not.toBeNull();
    const analyzedSweep = analyzeSingleLineCwEprSpectrum(
      parsedSweep!.fieldMt,
      parsedSweep!.dYdB,
      9.85,
    );
    expect(analyzedSweep.gFactorResult.g).toBeCloseTo(2.003, 3);
    expect(analyzedSweep.gFactorResult.classification.species).toBe("O-vacancy");
    expect(buildCwEprDerivativeSvg(singleSim, "V_O")).toContain("CW-EPR First-Derivative");
  });

  it("8. distinguishes dynamic collisional vs static ground-state Stern-Volmer quenching and fits bi-exponential & tail TCSPC lifetimes", () => {
    const dynamicPts = parseSternVolmerPointsText(
      "0.000, 1000, 500\n0.002, 500, 250\n0.004, 333.33, 166.67\n0.006, 250, 125",
    );
    const dynSv = analyzeSternVolmerQuenching({ points: dynamicPts });
    expect(dynSv.mechanism).toBe("dynamic_collisional");
    expect(dynSv.kSvPerM).toBeCloseTo(500, 1);
    expect(dynSv.kqPerMPerSec!).toBeCloseTo(1.0e9, -7);

    const staticPts = parseSternVolmerPointsText(
      "0.000, 1000, 5.0\n0.002, 500, 4.99\n0.004, 333.3, 4.98\n0.006, 250, 4.97",
    );
    const statSv = analyzeSternVolmerQuenching({ points: staticPts });
    expect(statSv.mechanism).toBe("static_ground_state");

    const biInput = { a1: 0.75, tau1Ns: 2.0, a2: 0.25, tau2Ns: 10.0, quantumYield: 0.5 };
    const biMetrics = computeBiExponentialLifetimeMetrics(biInput);
    // Amplitude average = 0.75*2 + 0.25*10 = 4.0 ns
    expect(biMetrics.amplitudeAverageTauNs).toBeCloseTo(4.0, 6);
    // Intensity average = (1.5*2 + 2.5*10) / (1.5 + 2.5) = 28 / 4 = 7.0 ns
    expect(biMetrics.intensityAverageTauNs).toBeCloseTo(7.0, 6);
    expect(biMetrics.radiativeRatePerSec!).toBeCloseTo(0.5 / 4e-9, -5);
    expect(biMetrics.nonRadiativeRatePerSec!).toBeCloseTo(0.5 / 4e-9, -5);

    // Mono-exponential TCSPC tail with true tau = 12.5 ns + 10 dark counts
    const rawTraceText = [0, 5, 10, 15, 20, 25]
      .map((t) => `${t}\t${(2000 * Math.exp(-t / 12.5) + 10).toFixed(4)}`)
      .join("\n");
    const parsedTrace = parseTcspcTraceText(rawTraceText);
    const tail = fitMonoExponentialTcspcTail(parsedTrace, 10);
    expect(tail.tauNs).toBeCloseTo(12.5, 2);
    expect(tail.rSquared).toBeGreaterThan(0.9999);

    const svg = buildSternVolmerAndTcspcSvg(dynSv, biMetrics, biInput);
    expect(svg).toContain("Stern-Volmer");
    expect(svg).toContain("Bi-Exponential TCSPC");
  });
});
