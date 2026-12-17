import { describe, expect, it } from "vitest";
import {
  buildCrossPaperInputsFromLookupItems,
  detectCrossPaperEvidenceConflicts,
  parseConditionTemperatureC,
  parseConditionYieldPercent,
  type CrossPaperEvidenceInput,
} from "./crossPaperConflictDetector.js";
import type {
  ExtractedReactionConditionRow,
  PublicLookupPaperItem,
} from "./publicLookupTypes.js";

describe("Cross-Paper Scientific Consensus & Evidence Conflict Detector", () => {
  it("1. enforces zero-hallucination behavior on empty inputs", () => {
    const emptyPositional = detectCrossPaperEvidenceConflicts([]);
    const emptyObject = detectCrossPaperEvidenceConflicts({
      papers: [],
      conditions: [],
    });

    expect(emptyPositional).toEqual(emptyObject);
    expect(emptyPositional.analyzedPaperCount).toBe(0);
    expect(emptyPositional.analyzedConditionCount).toBe(0);
    expect(emptyPositional.overallVerdict).toBe("no_evidence");
    expect(emptyPositional.hasConflicts).toBe(false);
    expect(emptyPositional.hasRetractionContamination).toBe(false);
    expect(emptyPositional.consensusCount).toBe(0);
    expect(emptyPositional.contestedCount).toBe(0);
    expect(emptyPositional.singleReportCount).toBe(0);
    expect(emptyPositional.outlierCount).toBe(0);
    expect(emptyPositional.dimensions).toEqual([]);
    expect(emptyPositional.quantitativeGroups).toEqual([]);
    expect(emptyPositional.outliers).toEqual([]);
    expect(emptyPositional.retractionAlerts).toEqual([]);
    expect(emptyPositional.conflictSummaryMarkdown).toContain(
      "No literature passages or reaction condition rows were provided",
    );
  });

  it("2. enforces zero-hallucination on neutral characterization passages and consistent conditions (no false matches on TiO2, Ce0.9Zr0.1O2, surface -OH, or BET N2 adsorption-desorption)", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "[#1]",
        title: "Textural Characterization of Anatase TiO2",
        doi: "10.1021/acs.jpcc.1c00001",
        year: 2022,
        text: "XRD confirmed pure anatase TiO2 and Ce0.9Zr0.1O2 solid solution. Specific surface area was determined from N2 adsorption-desorption isotherms at 77 K.",
      },
      {
        sourceRef: "[#2]",
        title: "FTIR Surface Spectroscopy of Oxide Supports",
        doi: "10.1021/acs.jpcc.2c00002",
        year: 2023,
        text: "Broad FTIR bands near 3420 cm-1 correspond to surface -OH stretching vibrations on EtOH-washed SiO2.",
      },
      {
        sourceRef: "[#3]",
        title: "Reproducible Aerobic Oxidation Protocol",
        doi: "10.1021/acs.jpcc.3c00003",
        year: 2024,
        text: "Catalyst recycling over five consecutive runs preserved crystallinity and morphology.",
      },
      {
        sourceRef: "[#4]",
        title: "Scale-Up Fixed-Bed Evaluation",
        doi: "10.1021/acs.jpcc.4c00004",
        year: 2024,
        text: "Mass balance closed within 99.1% across continuous-flow operation.",
      },
    ];

    const conditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1]",
        paperTitle: papers[0]!.title,
        substrateToProduct: "HMF -> DFF",
        temperatureC: 80,
        yieldOrSelectivity: "74% yield",
        evidenceSnippet: "74% yield at 80 °C.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: papers[1]!.title,
        substrateToProduct: "HMF → DFF",
        temperatureC: 82,
        yieldOrSelectivity: "77% yield",
        evidenceSnippet: "77% yield at 82 °C.",
      },
      {
        sourceRef: "[#3]",
        paperTitle: papers[2]!.title,
        substrateToProduct: "HMF to DFF",
        temperatureC: 85,
        yieldOrSelectivity: "79% yield",
        evidenceSnippet: "79% yield at 85 °C.",
      },
      {
        sourceRef: "[#4]",
        paperTitle: papers[3]!.title,
        substrateToProduct: "HMF -> DFF",
        temperatureC: 90,
        yieldOrSelectivity: "81% yield",
        evidenceSnippet: "81% yield at 90 °C.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers, conditions);

    expect(report.dimensions).toHaveLength(0);
    expect(report.outliers).toHaveLength(0);
    expect(report.retractionAlerts).toHaveLength(0);
    expect(report.hasConflicts).toBe(false);
    expect(report.overallVerdict).toBe("consensus_aligned");
    expect(report.quantitativeGroups).toHaveLength(1);
    expect(report.quantitativeGroups[0]!.yieldStats?.median).toBe(78);
  });

  it("3. detects contested Reactive Oxygen Species (¹O₂ vs O₂•⁻ vs •OH vs MvK) while respecting clause-level ruled-out exclusions", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "P1",
        title: "Singlet Oxygen Mediated Photocatalytic Oxidation",
        year: 2021,
        text: "TEMP-EPR and NaN3 quenching confirmed singlet oxygen (¹O₂) as the sole active oxidant, whereas superoxide radical (O₂•⁻) and hydroxyl radical (•OH) were ruled out.",
      },
      {
        sourceRef: "P2",
        title: "Superoxide Radical Pathway on Defective g-C3N4",
        year: 2022,
        text: "DMPO spin-trapping established that superoxide (O2•-) drives selective oxidation rather than singlet oxygen (1O2).",
      },
      {
        sourceRef: "P3",
        title: "Mars-van Krevelen Lattice Oxygen Redox over MnO2",
        year: 2023,
        text: "18O2 isotopic labeling ruled out hydroxyl radicals (•OH) and demonstrated a Mars-van Krevelen (MvK) lattice oxygen mechanism.",
      },
      {
        sourceRef: "P4",
        title: "Lattice Oxygen Participation in α-MnO2 Catalysis",
        year: 2024,
        text: " Lattice oxygen directly oxidizes the adsorbed alkoxide intermediate via a classic Mars-van Krevelen cycle.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);

    expect(report.hasConflicts).toBe(true);
    expect(report.overallVerdict).toBe("conflicts_detected");
    expect(report.contestedCount).toBe(1);

    const ros = report.dimensions.find(
      (d) => d.dimension === "reactive_oxygen_species",
    );
    expect(ros).toBeDefined();
    expect(ros!.classification).toBe("contested");
    expect(ros!.totalMentioningPapers).toBe(4);

    const singletStance = ros!.stances.find(
      (s) => s.stanceId === "singlet_oxygen",
    );
    const superoxideStance = ros!.stances.find(
      (s) => s.stanceId === "superoxide_radical",
    );
    const hydroxylStance = ros!.stances.find(
      (s) => s.stanceId === "hydroxyl_radical",
    );
    const mvkStance = ros!.stances.find(
      (s) => s.stanceId === "mars_van_krevelen",
    );

    expect(singletStance?.supportingRefs).toEqual(["[P1]"]);
    expect(superoxideStance?.supportingRefs).toEqual(["[P2]"]);
    // •OH was only mentioned to be ruled out in P1 and P3 — never affirmed!
    expect(hydroxylStance).toBeUndefined();
    expect(mvkStance?.supportingRefs).toEqual(["[P3]", "[P4]"]);

    // Verify ruled-out species were captured in excludedMentions instead of false-positive stances
    expect(
      ros!.excludedMentions.some(
        (m) => m.stanceId === "hydroxyl_radical" && m.bracketedRef === "[P1]",
      ),
    ).toBe(true);
    expect(
      ros!.excludedMentions.some(
        (m) => m.stanceId === "singlet_oxygen" && m.bracketedRef === "[P2]",
      ),
    ).toBe(true);

    expect(report.conflictSummaryMarkdown).toContain("`contested`");
    expect(report.conflictSummaryMarkdown).toContain("[P1]");
    expect(report.conflictSummaryMarkdown).toContain("[P3], [P4]");
  });

  it("4. classifies Rate-Determining Step (RDS) as consensus when all mentioning papers agree on β-hydride elimination", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "[#1]",
        title: "Pd-Catalyzed Aerobic Alcohol Oxidation Kinetics",
        text: "A large primary kinetic isotope effect (kH/kD = 4.3) establishes β-hydride elimination as the rate-determining step (RDS).",
      },
      {
        sourceRef: "[#2]",
        title: "DFT Free-Energy Landscape on Au-Pd Alloy",
        text: "Rapid O2 activation precedes the turnover-limiting β-H elimination step, which exhibits the highest activation barrier (1.38 eV).",
      },
      {
        sourceRef: "[#3]",
        title: "Operando DRIFTS Study of Alkoxide Dehydrogenation",
        text: "动力学同位素实验表明 β-氢消除是该催化循环的决速步，而非 C-H 键活化。",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);

    expect(report.hasConflicts).toBe(false);
    expect(report.overallVerdict).toBe("consensus_aligned");
    expect(report.consensusCount).toBe(1);

    const rds = report.dimensions.find(
      (d) => d.dimension === "rate_determining_step",
    );
    expect(rds).toBeDefined();
    expect(rds!.classification).toBe("consensus");
    expect(rds!.totalMentioningPapers).toBe(3);
    expect(rds!.stances).toHaveLength(1);
    expect(rds!.stances[0]!.stanceId).toBe("beta_hydride_elimination");
    expect(rds!.stances[0]!.supportingRefs).toEqual(["[#1]", "[#2]", "[#3]"]);
  });

  it("5. detects contested Rate-Determining Step across C-H cleavage, O2 activation, and product desorption", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "[RefA]",
        title: "Benzylic C-H Scission Kinetics",
        text: "KIE measurements (kH/kD = 5.1) confirm benzylic C-H cleavage as the rate-determining step.",
      },
      {
        sourceRef: "[RefB]",
        title: "Oxygen Vacancy Driven Dioxygen Splitting",
        text: "Zero-order dependence on substrate and first-order pO2 kinetics prove O2 activation is the rate-limiting step rather than C-H cleavage.",
      },
      {
        sourceRef: "[RefC]",
        title: "Aldehyde Over-Binding at Low Temperature",
        text: "At 30 °C, strong carbonyl adsorption makes product desorption the turnover-limiting step (RDS).",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);

    const rds = report.dimensions.find(
      (d) => d.dimension === "rate_determining_step",
    );
    expect(rds).toBeDefined();
    expect(rds!.classification).toBe("contested");
    expect(
      rds!.stances.map((s) => ({
        id: s.stanceId,
        refs: s.supportingRefs,
      })),
    ).toEqual([
      { id: "ch_cleavage", refs: ["[RefA]"] },
      { id: "o2_activation", refs: ["[RefB]"] },
      { id: "desorption", refs: ["[RefC]"] },
    ]);
  });

  it("6. detects contested Solvent Role (protic water promotion vs water-induced deactivation/inhibition) without misclassifying water-resistant catalysts", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "S1",
        title: "Proton-Shuttle Catalysis in Aqueous Alcohol Oxidation",
        text: "Addition of water markedly accelerates turnover via a hydrogen-bonding network and proton-shuttle assistance.",
      },
      {
        sourceRef: "S2",
        title: "Bilingual Synergistic Water Promotion Report",
        text: "DFT计算证实质子性水通过质子梭机制显著促进反应进行。",
      },
      {
        sourceRef: "S3",
        title: "Lewis Acid Site Poisoning by Adventitious Moisture",
        text: "Trace water strongly inhibits catalytic activity by blocking Lewis acid sites and causing water-induced catalyst deactivation.",
      },
      {
        sourceRef: "S4",
        title: "Hydrophobic Shell Catalyst Control",
        text: "Encapsulation in a hydrophobic organosilica shell prevented water-induced deactivation during recycling.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);

    const solvent = report.dimensions.find(
      (d) => d.dimension === "solvent_role",
    );
    expect(solvent).toBeDefined();
    expect(solvent!.classification).toBe("contested");
    expect(solvent!.totalMentioningPapers).toBe(3);

    const promo = solvent!.stances.find(
      (s) => s.stanceId === "protic_water_promotion",
    );
    const deact = solvent!.stances.find(
      (s) => s.stanceId === "water_deactivation_inhibition",
    );

    expect(promo?.supportingRefs).toEqual(["[S1]", "[S2]"]);
    // S4 stated hydrophobic shell *prevented* water-induced deactivation, so only S3 supports deactivation!
    expect(deact?.supportingRefs).toEqual(["[S3]"]);
  });

  it("7. classifies single-paper claims as single_report and deduplicates multiple passages from the same sourceRef", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "[#1]",
        title: "Fenton-Like Hydroxyl Radical Oxidation — Abstract",
        text: "EPR with DMPO-OH confirmed hydroxyl radical (•OH) generation.",
      },
      {
        sourceRef: "[#1]",
        title: "Fenton-Like Hydroxyl Radical Oxidation — Results",
        text: "Coumarin fluorescence probing further verified hydroxyl radicals (•OH) as the reactive species.",
      },
      {
        sourceRef: "[#2]",
        title: "Catalyst Synthesis Procedure Only",
        text: "Calcination at 500 °C in static air for 4 h afforded mesoporous nanorods.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);

    expect(report.analyzedPaperCount).toBe(2);
    expect(report.singleReportCount).toBe(1);
    expect(report.consensusCount).toBe(0);
    expect(report.contestedCount).toBe(0);
    expect(report.hasConflicts).toBe(false);

    const ros = report.dimensions[0]!;
    expect(ros.dimension).toBe("reactive_oxygen_species");
    expect(ros.classification).toBe("single_report");
    expect(ros.stances[0]!.stanceId).toBe("hydroxyl_radical");
    expect(ros.stances[0]!.supportingRefs).toEqual(["[#1]"]);
  });

  it("8. flags extreme coupled yield & temperature statistical outliers (98% at 25 °C when 4 peers report 45–62% at 100–120 °C) with exact median, IQR, MAD, robust z-score, and [sourceRef] provenance", () => {
    const conditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "P1",
        paperTitle: "Peer Study 1",
        substrateToProduct: "5-HMF -> 2,5-DFF",
        temperatureC: 100,
        yieldOrSelectivity: "45% yield",
        evidenceSnippet: "45% yield at 100 °C after 6 h.",
      },
      {
        sourceRef: "P2",
        paperTitle: "Peer Study 2",
        substrateToProduct: "5-HMF -> 2,5-DFF",
        temperatureC: 105,
        yieldOrSelectivity: "50% isolated yield",
        evidenceSnippet: "50% isolated yield at 105 °C.",
      },
      {
        sourceRef: "P3",
        paperTitle: "Peer Study 3",
        substrateToProduct: "5-HMF -> 2,5-DFF",
        temperatureC: 115,
        yieldOrSelectivity: "56% yield",
        evidenceSnippet: "56% yield at 115 °C.",
      },
      {
        sourceRef: "P4",
        paperTitle: "Peer Study 4",
        substrateToProduct: "5-HMF -> 2,5-DFF",
        temperatureC: 120,
        yieldOrSelectivity: "62% GC yield",
        evidenceSnippet: "62% GC yield at 120 °C.",
      },
      {
        sourceRef: "P5",
        paperTitle: "Anomalous Room-Temp Quantitative Claim",
        substrateToProduct: "5-HMF -> 2,5-DFF",
        temperatureC: 25,
        yieldOrSelectivity: "98% yield",
        evidenceSnippet: "Claimed 98% yield at 25 °C within 1 h.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts([], conditions);

    expect(report.hasConflicts).toBe(true);
    expect(report.overallVerdict).toBe("conflicts_detected");
    expect(report.outlierCount).toBe(2);
    expect(report.quantitativeGroups).toHaveLength(1);

    const group = report.quantitativeGroups[0]!;
    // Yields: [45, 50, 56, 62, 98] -> median = 56, Q1 = 50, Q3 = 62, IQR = 12, MAD = median([11,6,0,6,42]) = 6
    expect(group.yieldStats).toMatchObject({
      count: 5,
      distinctPaperCount: 5,
      min: 45,
      max: 98,
      median: 56,
      q1: 50,
      q3: 62,
      iqr: 12,
      mad: 6,
    });

    // Temps: [25, 100, 105, 115, 120] -> median = 105, Q1 = 100, Q3 = 115, IQR = 15, MAD = median([80,5,0,10,15]) = 10
    expect(group.temperatureStats).toMatchObject({
      count: 5,
      distinctPaperCount: 5,
      min: 25,
      max: 120,
      median: 105,
      q1: 100,
      q3: 115,
      iqr: 15,
      mad: 10,
    });

    const yieldOutlier = report.outliers.find(
      (o) => o.metric === "yield_percent",
    )!;
    const tempOutlier = report.outliers.find(
      (o) => o.metric === "temperature_c",
    )!;

    expect(yieldOutlier.bracketedRef).toBe("[P5]");
    expect(yieldOutlier.direction).toBe("high");
    expect(yieldOutlier.value).toBe(98);
    expect(yieldOutlier.peerRangeText).toBe("45–62%");
    expect(yieldOutlier.peerRefs).toEqual(["[P1]", "[P2]", "[P3]", "[P4]"]);
    expect(yieldOutlier.robustZScore).toBeCloseTo(4.72, 2);
    expect(yieldOutlier.exceedsTukeyFence).toBe(true);
    expect(yieldOutlier.coupledYieldTemperatureAnomaly).toBe(true);

    expect(tempOutlier.bracketedRef).toBe("[P5]");
    expect(tempOutlier.direction).toBe("low");
    expect(tempOutlier.value).toBe(25);
    expect(tempOutlier.peerRangeText).toBe("100–120 °C");
    expect(tempOutlier.robustZScore).toBeCloseTo(-5.4, 2);
    expect(tempOutlier.exceedsTukeyFence).toBe(true);
    expect(tempOutlier.coupledYieldTemperatureAnomaly).toBe(true);

    expect(report.conflictSummaryMarkdown).toContain("[P5]");
    expect(report.conflictSummaryMarkdown).toContain("45–62%");
    expect(report.conflictSummaryMarkdown).toContain("100–120 °C");
  });

  it("9. flags vice-versa low-yield / high-temperature outliers even when MAD === 0 across identical peers, while parsing r.t./Kelvin and ignoring pure selectivity percentages", () => {
    expect(
      parseConditionYieldPercent("99.4% selectivity, 88% isolated yield"),
    ).toBe(88);
    expect(parseConditionYieldPercent("99.2% ee")).toBeUndefined();
    expect(
      parseConditionTemperatureC({ temperatureRaw: "r.t." }),
    ).toBe(25);
    expect(
      parseConditionTemperatureC({ temperatureRaw: "298.15 K" }),
    ).toBe(25);

    const conditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1]",
        paperTitle: "Room-Temp Benchmark 1",
        temperatureRaw: "r.t.",
        yieldOrSelectivity: "99% selectivity, 88% isolated yield",
        evidenceSnippet: "88% isolated yield at r.t.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Room-Temp Benchmark 2",
        temperatureRaw: "298.15 K",
        yieldOrSelectivity: "88% yield",
        evidenceSnippet: "88% yield at 298.15 K.",
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Room-Temp Benchmark 3",
        temperatureRaw: "室温",
        yieldOrSelectivity: "产率 88%，选择性 98%",
        evidenceSnippet: "室温下产率 88%。",
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Room-Temp Benchmark 4",
        temperatureC: 25,
        yieldOrSelectivity: "88%",
        evidenceSnippet: "88% at 25 °C.",
      },
      {
        sourceRef: "[#5]",
        paperTitle: "Harsh Thermal Deactivation Report",
        temperatureC: 145,
        yieldOrSelectivity: "18% yield",
        evidenceSnippet: "Only 18% yield even at 145 °C.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts([], conditions);

    expect(report.quantitativeGroups[0]!.yieldStats?.mad).toBe(0);
    expect(report.quantitativeGroups[0]!.temperatureStats?.mad).toBe(0);
    expect(report.outliers).toHaveLength(2);

    const lowYield = report.outliers.find(
      (o) => o.metric === "yield_percent",
    )!;
    const highTemp = report.outliers.find(
      (o) => o.metric === "temperature_c",
    )!;

    expect(lowYield.bracketedRef).toBe("[#5]");
    expect(lowYield.direction).toBe("low");
    expect(lowYield.value).toBe(18);
    expect(lowYield.peerRangeText).toBe("88%");
    expect(Number.isFinite(lowYield.robustZScore)).toBe(true);
    expect(lowYield.robustZScore).toBeLessThan(-10);

    expect(highTemp.bracketedRef).toBe("[#5]");
    expect(highTemp.direction).toBe("high");
    expect(highTemp.value).toBe(145);
    expect(highTemp.peerRangeText).toBe("25 °C");
    expect(highTemp.coupledYieldTemperatureAnomaly).toBe(true);
  });

  it("10. isolates distinct multi-paper reaction transformations so different substrates do not cross-contaminate outlier baselines", () => {
    const conditions: ExtractedReactionConditionRow[] = [
      // Group A: HMF -> DFF (high temp 105-115 °C, moderate yield 50-56%)
      {
        sourceRef: "[A1]",
        paperTitle: "HMF 1",
        substrateToProduct: "HMF -> DFF",
        temperatureC: 105,
        yieldOrSelectivity: "50% yield",
        evidenceSnippet: "50% at 105 °C",
      },
      {
        sourceRef: "[A2]",
        paperTitle: "HMF 2",
        substrateToProduct: "HMF -> DFF",
        temperatureC: 110,
        yieldOrSelectivity: "53% yield",
        evidenceSnippet: "53% at 110 °C",
      },
      {
        sourceRef: "[A3]",
        paperTitle: "HMF 3",
        substrateToProduct: "HMF -> DFF",
        temperatureC: 115,
        yieldOrSelectivity: "56% yield",
        evidenceSnippet: "56% at 115 °C",
      },
      // Group B: Benzyl alcohol -> Benzaldehyde (mild 25-30 °C, high yield 92-96%)
      {
        sourceRef: "[B1]",
        paperTitle: "BnOH 1",
        substrateToProduct: "Benzyl alcohol -> Benzaldehyde",
        temperatureC: 25,
        yieldOrSelectivity: "92% yield",
        evidenceSnippet: "92% at 25 °C",
      },
      {
        sourceRef: "[B2]",
        paperTitle: "BnOH 2",
        substrateToProduct: "Benzyl alcohol -> Benzaldehyde",
        temperatureC: 28,
        yieldOrSelectivity: "94% yield",
        evidenceSnippet: "94% at 28 °C",
      },
      {
        sourceRef: "[B3]",
        paperTitle: "BnOH 3",
        substrateToProduct: "Benzyl alcohol -> Benzaldehyde",
        temperatureC: 30,
        yieldOrSelectivity: "96% yield",
        evidenceSnippet: "96% at 30 °C",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts([], conditions);

    expect(report.quantitativeGroups).toHaveLength(2);
    expect(report.outliers).toHaveLength(0);
    expect(report.hasConflicts).toBe(false);
  });

  it("11. flags critical Retraction Contamination Conflict when a mechanistic stance or outlier condition relies on a retracted paper (isRetracted: true)", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "[#1]",
        title: "Validated Isotopic Study of MvK Oxidation",
        doi: "10.1021/acscatal.2c01111",
        year: 2022,
        isRetracted: false,
        text: "18O labeling demonstrates a Mars-van Krevelen lattice oxygen mechanism with C-H cleavage as the rate-determining step.",
      },
      {
        sourceRef: "[#2]",
        title: "Independent Operando Confirmation of Lattice Oxygen Redox",
        doi: "10.1021/acscatal.3c02222",
        year: 2023,
        isRetracted: false,
        text: "Operando XANES confirms Mars-van Krevelen lattice oxygen participation and rate-determining C-H cleavage.",
      },
      {
        sourceRef: "[#3]",
        title: "Retracted Room-Temperature Singlet Oxygen Miracle Catalyst",
        doi: "10.1000/retracted.2021.9999",
        year: 2021,
        isRetracted: true,
        text: "EPR supposedly proved singlet oxygen (¹O₂) mediates room-temperature oxidation with C-H cleavage as the RDS.",
      },
    ];

    const conditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1]",
        paperTitle: papers[0]!.title,
        temperatureC: 110,
        yieldOrSelectivity: "58% yield",
        evidenceSnippet: "58% yield at 110 °C.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: papers[1]!.title,
        temperatureC: 115,
        yieldOrSelectivity: "61% yield",
        evidenceSnippet: "61% yield at 115 °C.",
      },
      {
        sourceRef: "[#3]",
        paperTitle: papers[2]!.title,
        temperatureC: 25,
        yieldOrSelectivity: "99% yield",
        evidenceSnippet: "99% yield at 25 °C.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts({ papers, conditions });

    expect(report.hasRetractionContamination).toBe(true);
    expect(report.hasConflicts).toBe(true);
    expect(report.overallVerdict).toBe("retraction_contaminated");
    expect(report.retractionAlerts).toHaveLength(1);

    const alert = report.retractionAlerts[0]!;
    expect(alert.bracketedRef).toBe("[#3]");
    expect(alert.severity).toBe("critical");
    expect(alert.doi).toBe("10.1000/retracted.2021.9999");
    expect(alert.affectedConditionCount).toBe(1);
    expect(alert.affectedDimensions).toContain("retraction_contamination");
    expect(alert.affectedDimensions).toContain("reactive_oxygen_species");
    expect(alert.affectedDimensions).toContain("rate_determining_step");
    expect(alert.soleSupportStanceLabels).toEqual([
      "Active Reactive Oxygen / Radical Species: Singlet Oxygen (¹O₂)",
    ]);

    // Check Dimension 1: ¹O₂ stance is flagged as solelyBackedByRetracted
    const ros = report.dimensions.find(
      (d) => d.dimension === "reactive_oxygen_species",
    )!;
    expect(ros.classification).toBe("contested");
    expect(ros.taintedByRetraction).toBe(true);
    const singlet = ros.stances.find((s) => s.stanceId === "singlet_oxygen")!;
    expect(singlet.solelyBackedByRetracted).toBe(true);
    expect(singlet.retractedRefs).toEqual(["[#3]"]);

    // Check Dimension 2: RDS consensus is marked taintedByRetraction because [#3] is in supportingRefs
    const rds = report.dimensions.find(
      (d) => d.dimension === "rate_determining_step",
    )!;
    expect(rds.classification).toBe("consensus");
    expect(rds.taintedByRetraction).toBe(true);
    expect(rds.retractedRefs).toEqual(["[#3]"]);

    // Check Dimension 4: Retraction Contamination Conflict
    const retractDim = report.dimensions.find(
      (d) => d.dimension === "retraction_contamination",
    )!;
    expect(retractDim.classification).toBe("contested");
    expect(retractDim.retractedRefs).toEqual(["[#3]"]);

    // Check outlier marks retracted source provenance
    expect(report.outliers.every((o) => o.isRetracted)).toBe(true);
    expect(report.conflictSummaryMarkdown).toContain(
      "Retraction Contamination Alerts",
    );
    expect(report.conflictSummaryMarkdown).toContain("*(RETRACTED ONLY)*");
  });

  it("12. converts PublicLookupPaperItem records cleanly (including editorialAlerts withdrawal/retraction flags) and produces deterministic output across both call overloads", () => {
    const lookupItems: PublicLookupPaperItem[] = [
      {
        id: "oa-1",
        title: "Superoxide Radical Oxidation over TiO2",
        authors: ["Alice Zhang"],
        year: 2023,
        doi: "10.1021/jacs.3c00001",
        isOpenAccess: true,
        abstract:
          "EPR confirms superoxide radical (O2•-) as the primary reactive oxygen species.",
        fullTextSnippets: [
          {
            section: "Mechanism",
            text: "Protic water promotes proton transfer during O2•- formation.",
            source: "europepmc-xml",
          },
        ],
        matchedSources: ["openalex"],
        matchedQueries: ["superoxide TiO2"],
        relevanceScore: 0.95,
      },
      {
        id: "oa-2",
        title: "Withdrawn Singlet Oxygen Claim",
        authors: ["Bob Li"],
        year: 2020,
        doi: "10.1021/jacs.0c09999",
        isOpenAccess: false,
        isRetracted: false,
        editorialAlerts: [
          {
            kind: "withdrawn",
            label: "Withdrawn by publisher",
            source: "crossref",
          },
        ],
        abstract:
          "Singlet oxygen (1O2) was claimed as active species while trace water inhibits active sites.",
        fullTextSnippets: [],
        matchedSources: ["crossref"],
        matchedQueries: ["singlet oxygen"],
        relevanceScore: 0.72,
      },
    ];

    const converted = buildCrossPaperInputsFromLookupItems(lookupItems);
    expect(converted).toHaveLength(2);
    expect(converted[0]!.sourceRef).toBe("[#1]");
    expect(converted[0]!.isRetracted).toBe(false);
    expect(converted[1]!.sourceRef).toBe("[#2]");
    expect(converted[1]!.isRetracted).toBe(true);

    const viaPositional = detectCrossPaperEvidenceConflicts(converted);
    const viaObject = detectCrossPaperEvidenceConflicts({ papers: converted });

    expect(viaPositional).toEqual(viaObject);
    expect(viaPositional.hasRetractionContamination).toBe(true);
    expect(viaPositional.contestedCount).toBe(3); // ROS + Solvent Role + Retraction Contamination
  });

  it("13. handles coordinated verb phrases ('confirmed X and ruled out Y') and double negations ('cannot be ruled out') accurately", () => {
    const papers: CrossPaperEvidenceInput[] = [
      {
        sourceRef: "VP1",
        title: "Forward VP Coordination",
        text: "Scavenging assays confirmed singlet oxygen (¹O₂) and ruled out hydroxyl radical (•OH).",
      },
      {
        sourceRef: "VP2",
        title: "Double Negation Retention",
        text: "At elevated O2 pressure, superoxide radical (O2•-) participation cannot be ruled out.",
      },
    ];

    const report = detectCrossPaperEvidenceConflicts(papers);
    const ros = report.dimensions.find(
      (d) => d.dimension === "reactive_oxygen_species",
    )!;

    expect(ros.classification).toBe("contested");
    expect(
      ros.stances.map((s) => ({ id: s.stanceId, refs: s.supportingRefs })),
    ).toEqual([
      { id: "singlet_oxygen", refs: ["[VP1]"] },
      { id: "superoxide_radical", refs: ["[VP2]"] },
    ]);
  });
});
