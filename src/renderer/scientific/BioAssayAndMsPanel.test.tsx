import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BioAssayAndMsPanel,
  matchMeasuredMs2PeaksToPeptideFragments,
  parseDoseResponseCsv,
  parseItcIsothermCsv,
  parseMicroplateSamplesCsv,
  parseMicroplateStandardsCsv,
  parseMsPeakListCsv,
  parseRawItcInjectionsCsv,
} from "./BioAssayAndMsPanel";
import {
  computeChengPrusoffKi,
  computeChouTalalayCi,
  fitDoseResponse4Pl,
} from "../../shared/scientific-engines/bio-manuscript/doseResponse4PlSynergy";
import {
  convertRawItcInjectionsToIsotherm,
  fitItcWisemanIsotherm,
  simulateWisemanIsotherm,
} from "../../shared/scientific-engines/bio-manuscript/itcWisemanBindingIsotherm";
import { analyzePeptideByFragmentIons } from "../../shared/scientific-engines/bio-manuscript/peptideByFragmentIon";
import {
  auditPrimerPair,
  calculatePcrMasterMix,
} from "../../shared/scientific-engines/bio-manuscript/oligoNearestNeighborPcr";
import {
  analyzeMsNeutralLossAdductNetwork,
  computeAdductMzFromNeutralMass,
} from "../../shared/scientific-engines/bio-manuscript/msNeutralLossAdductMatrix";
import {
  analyzeKendrickPolymerSeries,
  KENDRICK_BASE_UNITS,
} from "../../shared/scientific-engines/bio-manuscript/kendrickMassDefectPolymer";
import {
  parse96WellGrid,
  quantifyMicroplateAssay,
} from "../../shared/scientific-engines/bio-manuscript/colorimetricMicroplateAssay";

const FORBIDDEN_TAG_OPEN = "<" + "kbd";

describe("BioAssayAndMsPanel — SSR & Deterministic Scientific Engine Suite", () => {
  it("renders Sub-Tab 1 (4PL IC50/EC50, Cheng-Prusoff Ki & Chou-Talalay CI) with Liquid Glass card & safe data-URI SVG", () => {
    const html = renderToStaticMarkup(<BioAssayAndMsPanel defaultOpen defaultTab="dose-synergy" />);

    expect(html).toContain("Chemical Biology, Bioassay &amp; Mass Spectrometry Network Workbench");
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain("Relative IC50");
    expect(html).toContain("Cheng-Prusoff Ki (competitive)");
    expect(html).toContain("Chou-Talalay Combination Index");
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain(FORBIDDEN_TAG_OPEN);
  });

  it("renders Sub-Tab 2 (ITC Wiseman Binding Isotherm) with thermodynamic profile & safe data-URI SVG", () => {
    const html = renderToStaticMarkup(<BioAssayAndMsPanel defaultOpen defaultTab="itc-wiseman" />);

    expect(html).toContain("Affinity Ka / Kd");
    expect(html).toContain("Stoichiometry n &amp; Wiseman c");
    expect(html).toContain("Binding Enthalpy ΔH°");
    expect(html).toContain("Gibbs Free Energy ΔG°");
    expect(html).toContain("Entropic Term -TΔS°");
    expect(html).toContain('alt="ITC Wiseman Binding Isotherm SVG"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).not.toContain(FORBIDDEN_TAG_OPEN);
  });

  it("renders Sub-Tab 3 (Peptide pI / ε280 & Tandem MS/MS b/y Matcher) with cleavage ladder and matched fragment peaks", () => {
    const html = renderToStaticMarkup(<BioAssayAndMsPanel defaultOpen defaultTab="peptide-ms2" />);

    expect(html).toContain("Ac-RDVAS(Phospho)YHWC(Cam)K-NH2");
    expect(html).toContain("Pace Extinction ε280");
    expect(html).toContain("6990 M⁻¹cm⁻¹");
    expect(html).toContain("MS/MS b/y Bond Coverage");
    expect(html).toContain("Experimental MS/MS b/y Peak Assignments");
    expect(html).not.toContain(FORBIDDEN_TAG_OPEN);
  });

  it("renders Sub-Tab 4 (DNA Primer SantaLucia Tm, Dimer/Hairpin Audit & PCR Master-Mix) with pipetting schedule", () => {
    const html = renderToStaticMarkup(<BioAssayAndMsPanel defaultOpen defaultTab="primer-pcr" />);

    expect(html).toContain("Forward Primer Tm");
    expect(html).toContain("Reverse Primer Tm");
    expect(html).toContain("Recommended Annealing Ta");
    expect(html).toContain("PCR Master-Mix Pipetting Schedule");
    expect(html).toContain("Nuclease-Free Water");
    expect(html).toContain("5X Reaction Buffer");
    expect(html).toContain("DNA Polymerase");
    expect(html).not.toContain(FORBIDDEN_TAG_OPEN);
  });

  it("renders Sub-Tab 5 (HRMS Network, Polymer KMD SVG & 96-Well Microplate Quantifier) and supports collapsed mode", () => {
    const html = renderToStaticMarkup(
      <BioAssayAndMsPanel defaultOpen defaultTab="hrms-kmd-plate" />,
    );

    expect(html).toContain("5A. HRMS Pairwise Adduct &amp; Neutral-Loss Difference Network");
    expect(html).toContain("365.1687 Da");
    expect(html).toContain("-Boc (C5H8O2)");
    expect(html).toContain("-hexose (C6H10O5)");
    expect(html).toContain("5B. Polymer &amp; PFAS Kendrick Mass Defect (KMD)");
    expect(html).toContain('alt="Kendrick Mass Defect Polymer Bubble Plot"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).toContain("5C. 96-Well Colorimetric &amp; Fluorometric Microplate Quantifier");
    expect(html).toContain("Lysate-WT");
    expect(html).toContain("Eluate-Peak1");
    expect(html).toContain("Crude-Extract");
    expect(html).not.toContain(FORBIDDEN_TAG_OPEN);

    const collapsedHtml = renderToStaticMarkup(<BioAssayAndMsPanel defaultOpen={false} />);
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).not.toContain("5A. HRMS Pairwise Adduct");
    expect(collapsedHtml).not.toContain(FORBIDDEN_TAG_OPEN);
  });

  it("executes deterministic 4PL fitting, Cheng-Prusoff Ki conversion, and Chou-Talalay CI synergy calculation", () => {
    const csv = [
      "# EGFR Kinase Inhibition Curve",
      "concentration, response",
      "0, 100.0",
      "1, 90.9",
      "3, 76.9",
      "10, 50.0",
      "30, 25.0",
      "100, 9.1",
      "300, 3.2",
      "1000, 1.0",
    ].join("\n");
    const points = parseDoseResponseCsv(csv);
    expect(points).toHaveLength(8);

    const fit = fitDoseResponse4Pl(points);
    expect(fit.converged).toBe(true);
    expect(fit.direction).toBe("decreasing");
    expect(fit.ic50).toBeCloseTo(10.0, 1);
    expect(fit.rSquared).toBeGreaterThan(0.999);

    const kiComp = computeChengPrusoffKi({
      ic50: 12.0,
      substrateConcentration: 25,
      km: 12.5,
      mechanism: "competitive",
    });
    expect(kiComp.ic50ToKiRatio).toBeCloseTo(3.0, 6);
    expect(kiComp.ki).toBeCloseTo(4.0, 6);

    const ciSynergy = computeChouTalalayCi({
      drug1: { dm: 10, m: 1.0 },
      drug2: { dm: 100, m: 1.0 },
      dose1: 2.5,
      dose2: 25,
      fractionAffected: 0.5,
      exclusivity: "mutually-exclusive",
    });
    expect(ciSynergy.ci).toBeCloseTo(0.5, 6);
    expect(ciSynergy.interaction).toBe("synergy");
    expect(ciSynergy.dri1).toBeCloseTo(4.0, 6);
  });

  it("converts raw ITC injections and recovers Wiseman Ka, n, ΔH, ΔG, and -TΔS thermodynamics", () => {
    const trueKa = 1.0e6;
    const trueN = 1.0;
    const trueDeltaH = -40.0;
    const cellConcM = 25e-6;
    const sim = simulateWisemanIsotherm({
      Ka: trueKa,
      n: trueN,
      deltaH_kJ: trueDeltaH,
      dilutionHeat_kJ: -1.0,
      macromoleculeConc_M: cellConcM,
      numInjections: 18,
      maxMolarRatio: 2.4,
    });
    const csv = ["molarRatio\tdQdXt_kJ", ...sim.map((p) => `${p.molarRatio}\t${p.dQdXt_kJ}`)].join(
      "\n",
    );
    const parsed = parseItcIsothermCsv(csv);
    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M: cellConcM,
      points: parsed,
      temperature_K: 298.15,
    });

    expect(fit.n).toBeCloseTo(1.0, 2);
    expect(fit.deltaH_kJ).toBeCloseTo(-40.0, 1);
    expect(fit.Kd_uM).toBeCloseTo(1.0, 1);
    expect(fit.deltaG_kJ).toBeCloseTo(fit.deltaH_kJ + fit.minusTDeltaS_kJ, 6);
    expect(fit.wisemanAudit.inOptimalWindow).toBe(true);

    const rawParsed = parseRawItcInjectionsCsv("2.0, -35.0, -1.0\n2.0, -32.0, -1.0\n2.0, -18.0, -1.0");
    const converted = convertRawItcInjectionsToIsotherm({
      cellVolume_uL: 200,
      macromoleculeConc_M: 20e-6,
      syringeLigandConc_M: 400e-6,
      ...rawParsed,
    });
    expect(converted).toHaveLength(3);
    expect(converted[0]!.dQdXt_kJ).toBeCloseTo(-42.5, 4);
  });

  it("computes peptide pI / Pace ε280 and matches experimental MS/MS b/y fragment ions within sub-5 ppm", () => {
    const peptide = analyzePeptideByFragmentIons("Ac-YGGFLK-NH2", { pKaScale: "emboss" });
    expect(peptide.parsed.nTerminal).toBe("Ac");
    expect(peptide.parsed.cTerminal).toBe("NH2");
    expect(peptide.extinction280.epsilon280).toBe(1490);
    expect(peptide.isoelectricPoint).toBeGreaterThan(9.5);

    const b3 = peptide.bIons.find((b) => b.index === 3)!;
    const y4 = peptide.yIons.find((y) => y.index === 4)!;
    const ms2Peaks = parseMsPeakListCsv(
      `mz, intensity\n${(b3.monoisotopicMz1Plus + 0.0005).toFixed(5)}, 9500\n${(
        y4.monoisotopicMz1Plus - 0.0004
      ).toFixed(5)}, 7200\n999.9999, 800`,
    );

    const matchSummary = matchMeasuredMs2PeaksToPeptideFragments(peptide, ms2Peaks, 10, 0.01);
    expect(matchSummary.matchedPeakCount).toBe(2);
    expect(matchSummary.unmatchedPeakCount).toBe(1);
    expect(matchSummary.meanAbsPpmError).toBeLessThan(3.0);
    expect(matchSummary.coveredCleavageBonds).toEqual([2, 3]);
    expect(matchSummary.sequenceCoveragePercent).toBeCloseTo(40.0, 5);
  });

  it("audits SantaLucia/Owczarzy DNA primer pairs and balances PCR master-mix reagent volumes", () => {
    const audit = auditPrimerPair("5'-GAAGGTGAAGGTCGGAGTC-3'", "5'-GAAGATGGTGATGGGATTTC-3'", {
      oligoConcNanomolar: 250,
      naMillimolar: 50,
      mgMillimolar: 1.5,
      dntpMillimolar: 0.8,
      saltCorrection: "owczarzy2008",
    });
    expect(audit.forward.length).toBe(19);
    expect(audit.reverse.length).toBe(20);
    expect(audit.tmDifferenceCelsius).toBeLessThan(5.0);
    expect(audit.recommendedAnnealingTempCelsius).toBeCloseTo(
      Math.min(audit.forward.tmCelsius, audit.reverse.tmCelsius) - 3.0,
      2,
    );

    const mm = calculatePcrMasterMix({
      reactionCount: 10,
      reactionVolumeUl: 25,
      overagePercent: 10,
      templateVolumePerReactionUl: 1.5,
    });
    const perRxnSum = mm.rows.reduce((acc, r) => acc + r.volumePerReactionUl, 0);
    expect(perRxnSum).toBeCloseTo(25.0, 6);
    expect(mm.masterMixAliquotPerTubeUl + mm.individualAdditionPerTubeUl).toBeCloseTo(25.0, 6);
    expect(mm.scaleFactor).toBeCloseTo(11.0, 6);
  });

  it("clusters HRMS adduct networks, PEG Kendrick Mass Defect oligomers, and 96-well plate QC flags", () => {
    const targetM = 250.1205;
    const hrmsNetwork = analyzeMsNeutralLossAdductNetwork({
      polarity: "positive",
      tolerancePpm: 8,
      peaks: [
        { mz: computeAdductMzFromNeutralMass(targetM, "[M+H]+") - 18.010565, intensity: 40000 },
        { mz: computeAdductMzFromNeutralMass(targetM, "[M+H]+"), intensity: 100000 },
        { mz: computeAdductMzFromNeutralMass(targetM, "[M+Na]+"), intensity: 75000 },
        { mz: computeAdductMzFromNeutralMass(targetM, "[2M+Na]+"), intensity: 25000 },
      ],
    });
    expect(hrmsNetwork.bestNeutralCandidate).not.toBeNull();
    expect(hrmsNetwork.bestNeutralCandidate!.neutralMassDa).toBeCloseTo(targetM, 3);
    expect(hrmsNetwork.neutralLossMatches.some((m) => m.lossId === "H2O")).toBe(true);

    const pegPeaks = [5, 6, 7, 8, 9].map((n) => ({
      mz: n * KENDRICK_BASE_UNITS.C2H4O.exactMass + 18.01056 + 22.98922,
      intensity: 50000 - Math.abs(7 - n) * 10000,
    }));
    const kmd = analyzeKendrickPolymerSeries(pegPeaks, {
      baseUnit: "C2H4O",
      adductMass: 22.98922,
    });
    expect(kmd.series).toHaveLength(1);
    expect(kmd.series[0]!.memberCount).toBe(5);
    expect(kmd.series[0]!.endGroupMass).toBeCloseTo(18.01056, 2);
    expect(kmd.series[0]!.pdi).toBeGreaterThanOrEqual(1.0);
    expect(kmd.svg).toContain("<svg");

    const gridRows = Array.from({ length: 8 }, (_, r) =>
      Array.from({ length: 12 }, (__, c) => Number((0.1 + r * 0.05 + c * 0.02).toFixed(3))).join(","),
    ).join("\n");
    const gridMap = parse96WellGrid(gridRows);
    expect(Object.keys(gridMap)).toHaveLength(96);

    const standards = parseMicroplateStandardsCsv(
      "0, Std0, B1:0.080|B2:0.082\n25, Std25, B7:0.205|B8:0.207\n100, Std100, B3:0.580|B4:0.584\n200, Std200, B5:1.080|B6:1.086",
    );
    const samples = parseMicroplateSamplesCsv(
      "S1, 2, C1:0.330|C2:0.334\nS_Sat, 1, C3:2.810|C4:2.790",
    );
    const plateRes = quantifyMicroplateAssay({
      assayType: "BCA",
      blankWells: [
        { wellId: "A1", signal: 0.08 },
        { wellId: "A2", signal: 0.082 },
      ],
      standards,
      samples,
    });
    expect(plateRes.samples[0]!.rangeStatus).toBe("within_range");
    expect(plateRes.samples[0]!.dilutionCorrectedConcentration).toBeCloseTo(100, 0);
    expect(plateRes.samples[1]!.isSaturated).toBe(true);
    expect(plateRes.qcSummary.saturatedWellIds).toEqual(["C3", "C4"]);
  });
});
