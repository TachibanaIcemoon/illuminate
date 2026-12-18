import { afterEach, describe, expect, it, vi } from "vitest";
import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import { verifyFairRoCrateBundleIntegrity } from "../../shared/literature/fairRoCrateExporter";
import type { Paper } from "../../shared/models";
import { predictEyringRateConstant } from "../../shared/scientific-engines/kineticsThermodynamics";
import {
  researchToolNames,
  researchToolSpecification,
  researchToolTitle,
} from "../research/context";
import {
  OPEN_SKILL_TOOLS,
  checkSkillToolAccess,
  findConversationSkill,
} from "../research/conversationSkills";
import {
  OPEN_NATURAL_LANGUAGE_TOOL_SPEC,
  OPEN_SKILL_TOOL_DEFINITIONS,
  SCIENTIFIC_OPEN_TOOL_NAMES,
} from "../research/openSkillCatalog";
import { createResearchToolRunner } from "../research/researchToolRunner";
import type {
  ResearchAgentMode,
  ResearchConversation,
  ResearchToolCall,
} from "../research/types";
import { clearPaperLookupCache, seedPaperPagesCache } from "./paperLookupEngine";

const toolCall = (
  tool: string,
  args: Record<string, unknown> = {},
): ResearchToolCall => ({
  action: "tool",
  tool,
  arguments: args,
});

function makeFixturePaper(overrides: Partial<Paper> & { id: string; title: string }): Paper {
  return {
    filename: `${overrides.id}.pdf`,
    pageCount: 4,
    addedAt: 1_700_000_000_000,
    lastPage: 1,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: "",
    reports: {},
    ...overrides,
  };
}

function createTestRunner(options?: {
  mode?: ResearchAgentMode;
  projectID?: string;
  projectName?: string;
  paperFolderIDs?: string[];
  papers?: readonly Paper[];
  skillId?: string;
  api?: Partial<IlluminateAPI>;
  citations?: ResearchPaperSearchResult[];
}) {
  const projectID = options?.projectID ?? "proj-sci-1";
  const projects = [
    {
      id: projectID,
      name: options?.projectName ?? "HMF 选择性催化氧化课题",
      createdAt: 1,
      updatedAt: 1,
      paperFolderIDs: options?.paperFolderIDs ?? ["folder-hmf"],
    },
  ];
  const conversation: ResearchConversation = {
    id: "conv-sci-test",
    projectID,
    title: "科学计算与文献合规测试",
    createdAt: 1,
    updatedAt: 1,
    draft: "",
    mode: options?.mode ?? "readOnly",
    messages: [],
  };
  const citations = options?.citations ?? [];
  const onNavigate = vi.fn();

  const run = createResearchToolRunner({
    conversation,
    question: "执行科学计算与文献审计验证",
    currentOptions: {
      projects: { projects, create: vi.fn() },
      papers: options?.papers ?? [],
      folders: [{ id: "folder-hmf", name: "HMF 氧化文献库" }],
      onNavigate,
    },
    getCurrentProjects: () => projects,
    getConversation: () => conversation,
    persist: vi.fn(async () => undefined),
    api: (options?.api ?? { literature: {} }) as unknown as IlluminateAPI,
    signal: new AbortController().signal,
    sessionID: "sess-sci-open",
    citations,
    skill: options?.skillId ? findConversationSkill(options.skillId) : undefined,
  });

  return { run, citations, onNavigate, conversation, projects };
}

afterEach(() => {
  clearPaperLookupCache();
});

describe("6 scientific calculation, compliance audit & FAIR RO-Crate open tools", () => {
  it("registers all 6 exact snake_case tool names across OPEN_SKILL_TOOLS, catalog specs, and distinct Chinese titles without altering literature.tools", () => {
    expect(SCIENTIFIC_OPEN_TOOL_NAMES).toEqual([
      "compute_kinetics_and_gibbs",
      "simulate_hrms_and_deconvolve",
      "compute_stoichiometry_and_green_metrics",
      "evaluate_electro_and_photocatalysis",
      "audit_literature_conflicts_and_si",
      "export_fair_rocrate_provenance",
      "run_scientific_suite_engine",
      "synthesize_literature_corpus",
    ]);

    const titles = new Set<string>();
    const fullSpec = researchToolSpecification();

    for (const tool of SCIENTIFIC_OPEN_TOOL_NAMES) {
      expect(OPEN_SKILL_TOOLS).toContain(tool);
      expect(researchToolNames).toContain(tool);
      expect(OPEN_SKILL_TOOL_DEFINITIONS[tool]).toBeDefined();
      expect(OPEN_SKILL_TOOL_DEFINITIONS[tool]!.startsWith("{")).toBe(true);
      expect(OPEN_SKILL_TOOL_DEFINITIONS[tool]!.includes("\n")).toBe(false);
      expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain(tool);
      expect(fullSpec.split("\n").some((line) => line.startsWith(`${tool} {`))).toBe(
        true,
      );

      const zhTitle = researchToolTitle(tool);
      expect(zhTitle).not.toBe(tool);
      expect(/[\u4e00-\u9fff]/.test(zhTitle)).toBe(true);
      titles.add(zhTitle);

      for (const skillId of ["project", "experiment", "design", "spectrum", "lookup", "literature"]) {
        const skill = findConversationSkill(skillId)!;
        expect(() => checkSkillToolAccess(skill, toolCall(tool, {}))).not.toThrow();
      }
    }

    // Every tool must have a distinct Chinese title
    expect(titles.size).toBe(SCIENTIFIC_OPEN_TOOL_NAMES.length);

    // Critical invariant: literature.tools remains untouched
    expect(findConversationSkill("literature")!.tools).toEqual([
      "paper_search_query",
      "paper_verify_doi",
      "paper_search_snippets",
      "paper_journal_metrics",
      "paper_citations",
      "paper_download",
      "paper_open_in_preview",
      "search_literature",
      "open_workspace",
    ]);
  });

  it("handles empty {} arguments in readOnly mode cleanly without TypeError, ReferenceError, or unknown-tool fallback", async () => {
    const { run } = createTestRunner({ mode: "readOnly", skillId: "project" });

    for (const tool of [
      "compute_kinetics_and_gibbs",
      "simulate_hrms_and_deconvolve",
      "compute_stoichiometry_and_green_metrics",
      "evaluate_electro_and_photocatalysis",
    ] as const) {
      let caught: unknown;
      try {
        await run(toolCall(tool, {}));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(TypeError);
      expect(caught).not.toBeInstanceOf(ReferenceError);
      expect((caught as Error).message).not.toMatch(
        /未知工具|该工具尚未接入|未注册的工具|未知的.*工具|工具未接入/,
      );
    }

    // Project-inspecting audit & provenance tools return grounded zero-hallucination JSON on {}
    const emptyAudit = JSON.parse(
      await run(toolCall("audit_literature_conflicts_and_si", {})),
    );
    expect(emptyAudit.ok).toBe(true);
    expect(emptyAudit.hasInput).toBe(false);
    expect(emptyAudit.conflictReport.overallVerdict).toBe("no_evidence");
    expect(emptyAudit.complianceReport.readinessScore).toBe(0);

    const emptyCrate = JSON.parse(
      await run(toolCall("export_fair_rocrate_provenance", {})),
    );
    expect(emptyCrate.ok).toBe(true);
    expect(emptyCrate.integrity.valid).toBe(true);
    expect(emptyCrate.rootMerkleSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("1. compute_kinetics_and_gibbs fits Arrhenius Ea, Eyring ΔH‡/ΔS‡/ΔG‡, KIE kH/kD, and Kozuch-Shaik Gibbs energetic span", async () => {
    const { run } = createTestRunner({ skillId: "experiment" });

    // Synthetic kinetic curve generated from exact Eyring law (ΔH‡ = 58.0 kJ/mol, ΔS‡ = -45.0 J/(mol·K))
    const exactEyringParams = {
      deltaHDaggerKJPerMol: 58.0,
      deltaSDaggerJPerMolK: -45.0,
    };
    const out = JSON.parse(
      await run(
        toolCall("compute_kinetics_and_gibbs", {
          points: [
            {
              temperatureK: 300,
              rateConstant: predictEyringRateConstant(exactEyringParams, 300),
              sigmaK: 1e-6,
            },
            {
              temperatureK: 315,
              rateConstant: predictEyringRateConstant(exactEyringParams, 315),
              sigmaK: 2e-6,
            },
            {
              temperatureK: 330,
              rateConstant: predictEyringRateConstant(exactEyringParams, 330),
              sigmaK: 5e-6,
            },
            {
              temperatureC: 71.85,
              rateConstant: predictEyringRateConstant(exactEyringParams, 345),
              sigmaK: 1e-5,
            },
          ],
          refTemperatureK: 298.15,
          kH: 0.084,
          kD: 0.0168,
          sigmaKH: 0.002,
          sigmaKD: 0.0005,
          temperatureK: 298.15,
          includeSvg: true,
          pathways: [
            {
              id: "cuox-ceo2",
              name: "CuOx/CeO2 Interfacial Pathway",
              states: [
                { label: "HMF + 0.5 O2", kind: "reactant", deltaGKJPerMol: 0 },
                { label: "HMF*", kind: "intermediate", deltaGKJPerMol: -18.5 },
                { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 24.6 },
                { label: "Alkoxide*", kind: "intermediate", deltaGKJPerMol: -26.4 },
                { label: "TS2 (C-H)", kind: "ts", deltaGKJPerMol: 59.2 },
                { label: "DFF + H2O", kind: "product", deltaGKJPerMol: -136.8 },
              ],
            },
            {
              id: "unpromoted",
              name: "Unpromoted CuOx",
              states: [
                { label: "HMF + 0.5 O2", kind: "reactant", deltaGKJPerMol: 0 },
                { label: "Alkoxide*", kind: "intermediate", deltaGKJPerMol: -11.0 },
                { label: "TS2 (C-H)", kind: "ts", deltaGKJPerMol: 91.5 },
                { label: "DFF + H2O", kind: "product", deltaGKJPerMol: -136.8 },
              ],
            },
          ],
        }),
      ),
    );

    expect(out.ok).toBe(true);
    expect(out.arrhenius.activationEnergyKJPerMol).toBeGreaterThan(59);
    expect(out.arrhenius.activationEnergyKJPerMol).toBeLessThan(63);
    expect(out.arrhenius.rSquared).toBeGreaterThan(0.999);
    expect(out.arrhenius.eaCi95).toHaveLength(2);

    expect(out.eyring.deltaHDaggerKJPerMol).toBeCloseTo(58.0, 3);
    expect(out.eyring.deltaSDaggerJPerMolK).toBeCloseTo(-45.0, 2);
    expect(out.eyring.deltaGDaggerKJPerMolAtRefT).toBeCloseTo(
      58.0 - (298.15 * -45.0) / 1000,
      2,
    );

    expect(out.kie.kie).toBeCloseTo(5.0, 3);
    expect(out.kie.regime).toBe("primary_classical_kie");
    expect(out.kie.deltaDeltaGDaggerKJPerMol).toBeGreaterThan(3.9);

    expect(out.gibbs.fastestPathwayId).toBe("cuox-ceo2");
    expect(out.gibbs.pathways[0].energeticSpanKJPerMol).toBeCloseTo(85.6, 1);
    expect(out.gibbs.selectivityRatioTopTwo).toBeGreaterThan(100);
    expect(out.gibbsSvg).toContain("<svg");
  });

  it("2. simulate_hrms_and_deconvolve simulates IUPAC HRMS isotope envelopes, checks 5-ppm accuracy, and deconvolves overlapping peaks with ALS + ICH Q2 LOD/LOQ", async () => {
    const { run } = createTestRunner({ skillId: "spectrum" });

    // 2a. HRMS simulation + <= 5 ppm verification for DFF (C6H4O3, [M+H]+ -> 125.02332)
    const hrmsOut = JSON.parse(
      await run(
        toolCall("simulate_hrms_and_deconvolve", {
          formula: "C6H4O3",
          adduct: "[M+H]+",
          measuredPeaks: [
            { mz: 125.0235, intensity: 100 },
            { mz: 126.0268, intensity: 6.6 },
          ],
          tolerancePpm: 5,
        }),
      ),
    );
    expect(hrmsOut.ok).toBe(true);
    expect(hrmsOut.isotopeEnvelope.monoisotopicMz).toBeCloseTo(125.02332, 4);
    expect(hrmsOut.hrmsVerification.passesJournal5PpmRule).toBe(true);
    expect(hrmsOut.hrmsVerification.verdict).toBe("verified");
    expect(hrmsOut.hrmsVerification.cosineSimilarity).toBeGreaterThan(0.99);

    // 2b. Spectral ALS baseline subtraction + overlapping doublet deconvolution + ICH Q2 SNR/LOD/LOQ
    const x: number[] = [];
    const y: number[] = [];
    const fourLn2 = 4 * Math.LN2;
    for (let i = 0; i <= 240; i += 1) {
      const wn = 1640 + i * 0.5; // 1640..1760 cm^-1
      const baseline = 0.08 + 0.0004 * (wn - 1640);
      const peak1 = 0.9 * Math.exp(-fourLn2 * ((wn - 1692) / 6) ** 2);
      const peak2 = 0.65 * Math.exp(-fourLn2 * ((wn - 1706) / 7) ** 2);
      const ripple = 0.0012 * Math.sin(i * 1.7);
      x.push(wn);
      y.push(baseline + peak1 + peak2 + ripple);
    }

    const specOut = JSON.parse(
      await run(
        toolCall("simulate_hrms_and_deconvolve", {
          x,
          y,
          lambda: 1e6,
          asymmetryP: 0.005,
          profile: "gaussian",
          initialCenters: [1692, 1706],
          noiseWindow: [1735, 1760],
          calibrationSlope: 500,
        }),
      ),
    );
    expect(specOut.ok).toBe(true);
    expect(specOut.alsBaseline.iterations).toBeGreaterThanOrEqual(1);
    expect(specOut.deconvolution.peaks).toHaveLength(2);
    expect(specOut.deconvolution.peaks[0].center).toBeCloseTo(1692, 0);
    expect(specOut.deconvolution.peaks[1].center).toBeCloseTo(1706, 0);
    expect(specOut.deconvolution.rSquared).toBeGreaterThan(0.98);
    expect(specOut.snrLodLoq.snr).toBeGreaterThan(50);
    expect(specOut.snrLodLoq.lod).toBeGreaterThan(0);
    expect(specOut.snrLodLoq.loq).toBeCloseTo(
      (specOut.snrLodLoq.lod * 10) / 3.3,
      5,
    );
  });

  it("3. compute_stoichiometry_and_green_metrics computes bench weighing/dispensing sheets, CHEM21 solvent tiers, and AE/RME/PMI/E-Factor green metrics", async () => {
    const { run } = createTestRunner({ skillId: "design" });

    const out = JSON.parse(
      await run(
        toolCall("compute_stoichiometry_and_green_metrics", {
          title: "HMF 催化有氧氧化制备 DFF",
          limitingSubstrateMmol: 1.0,
          solvent: "water",
          reagents: [
            {
              name: "HMF",
              role: "limiting_substrate",
              phase: "solid",
              molecularWeightGPerMol: 126.11,
              equivalents: 1.0,
              purityPercent: 98,
            },
            {
              name: "TEMPO",
              role: "catalyst",
              phase: "solid",
              molecularWeightGPerMol: 156.25,
              molPercent: 1.0,
            },
            {
              name: "Water",
              role: "solvent",
              phase: "solvent",
              fixedVolumeMl: 2.0,
            },
          ],
          product: {
            name: "DFF",
            molecularWeightGPerMol: 124.09,
            isolatedMassMg: 116.5,
          },
          conditions: {
            temperatureC: 80,
            timeHours: 4,
            heatingMode: "thermal",
          },
          catalystProfile: {
            mode: "organocatalyst",
            loadingMolPercent: 1.0,
          },
        }),
      ),
    );

    expect(out.ok).toBe(true);
    // HMF pure mass = 126.11 mg; @ 98% purity => ~128.68 mg
    expect(out.weighingSheet.rows[0].pureMassMg).toBeCloseTo(126.11, 2);
    expect(out.weighingSheet.rows[0].weighMassMg).toBeCloseTo(126.11 / 0.98, 2);
    // TEMPO 0.01 mmol * 156.25 = 1.5625 mg (< 2 mg micro-weighing warning!)
    expect(out.weighingSheet.warningDetails.some((w: { code: string }) => w.code === "micro_weighing")).toBe(
      true,
    );
    expect(out.weighingSheetMarkdown).toContain("HMF");

    // CHEM21 solvent assessment for Water
    expect(out.solventAssessment.tier).toBe("recommended");
    expect(out.solventAssessment.canonicalName).toBe("Water");

    // Green chemistry quantitative metrics
    expect(out.greenMetrics.atomEconomyPercent).toBeGreaterThan(95);
    expect(out.greenMetrics.processMassIntensity).toBeCloseTo(
      out.greenMetrics.eFactorComplete + 1,
      5,
    );
    expect(["A+", "A", "B"]).toContain(out.greenMetrics.grade);
    expect(out.greenReportMarkdown).toContain("Atom Economy");
  });

  it("4. evaluate_electro_and_photocatalysis computes OER polarization/Tafel, Faradaic efficiency, Cdl/ECSA, Randles EIS Nyquist fit, AQY %, and action spectrum correlation", async () => {
    const { run } = createTestRunner({ skillId: "experiment" });

    // Generate clean Randles semicircle points: Rs = 8 Ohm, Rct = 40 Ohm, tau = 0.001 s (Cdl = 25 uF)
    const rsTrue = 8;
    const rctTrue = 40;
    const tauTrue = 0.001;
    const nyquistPoints = [10, 50, 159.15, 500, 2000, 10000].map((freq) => {
      const u = 2 * Math.PI * freq * tauTrue;
      return {
        frequencyHz: freq,
        zRealOhm: rsTrue + rctTrue / (1 + u * u),
        zImagNegOhm: (rctTrue * u) / (1 + u * u),
      };
    });

    // Generate synthetic OER Tafel curve (E_eq = 1.229 V, Tafel slope = 60 mV/dec, Rs = 2 Ohm cm^2)
    const polarizationPoints = [0.5, 1, 2, 5, 10, 20, 50].map((j) => {
      const etaV = 0.24 + 0.06 * Math.log10(j);
      const measuredV = 1.229 + etaV + j * 1e-3 * 2;
      return {
        potentialVvsRHE: measuredV,
        currentDensityMaPerCm2: j,
      };
    });

    const out = JSON.parse(
      await run(
        toolCall("evaluate_electro_and_photocatalysis", {
          polarizationPoints,
          equilibriumPotentialVvsRHE: 1.229,
          solutionResistanceOhmCm2: 2,
          electronsTransferred: 2,
          productMmol: 0.05,
          totalChargeCoulombs: 10.15,
          cdlPoints: [
            { scanRateMvPerSec: 20, halfDeltaJMaPerCm2: 0.4 },
            { scanRateMvPerSec: 40, halfDeltaJMaPerCm2: 0.8 },
            { scanRateMvPerSec: 60, halfDeltaJMaPerCm2: 1.2 },
            { scanRateMvPerSec: 80, halfDeltaJMaPerCm2: 1.6 },
          ],
          geometricAreaCm2: 1.0,
          nyquistPoints,
          wavelengthNm: 420,
          irradianceMwPerCm2: 10,
          illuminatedAreaCm2: 1,
          irradiationTimeSec: 3600,
          electronsPerMolecule: 2,
          actionSpectrumMeasurements: [
            { wavelengthNm: 380, irradianceMwPerCm2: 8, productMmol: 0.062 },
            { wavelengthNm: 420, irradianceMwPerCm2: 10, productMmol: 0.075 },
            { wavelengthNm: 460, irradianceMwPerCm2: 10, productMmol: 0.038 },
            { wavelengthNm: 520, irradianceMwPerCm2: 12, productMmol: 0.004 },
          ],
          absorptionSpectrum: [
            { wavelengthNm: 380, absorbanceNormalized: 0.92 },
            { wavelengthNm: 420, absorbanceNormalized: 0.96 },
            { wavelengthNm: 460, absorbanceNormalized: 0.51 },
            { wavelengthNm: 520, absorbanceNormalized: 0.05 },
          ],
        }),
      ),
    );

    expect(out.ok).toBe(true);
    // Polarization & Tafel
    expect(out.polarization.eta10Mv).toBeCloseTo(300, 1);
    expect(out.polarization.tafelSlopeMvPerDec).toBeCloseTo(60, 1);
    expect(out.polarization.tafelRSquared).toBeGreaterThan(0.999);

    // Faradaic efficiency: Q_theo = 2 * 96485.33 * 0.00005 = 9.6485 C; FE = 9.6485 / 10.15 * 100 ≈ 95.06%
    expect(out.faradaicEfficiency.faradaicEfficiencyPercent).toBeCloseTo(95.06, 1);

    // Cdl & ECSA: slope = 0.4 mA/cm2 / 0.02 V/s = 20 mF/cm2; ECSA = 20 / 0.04 = 500 cm2
    expect(out.cdlAndEcsa.cdlMfPerCm2).toBeCloseTo(20, 3);
    expect(out.cdlAndEcsa.ecsaCm2).toBeCloseTo(500, 1);

    // Randles Nyquist
    expect(out.nyquistFit.rsOhm).toBeCloseTo(8, 2);
    expect(out.nyquistFit.rctOhm).toBeCloseTo(40, 2);
    expect(out.nyquistFit.converged).toBe(true);

    // Photocatalysis AQY & Action spectrum
    expect(out.apparentQuantumYield.aqyPercent).toBeGreaterThan(5);
    expect(out.apparentQuantumYield.photonEnergyEv).toBeCloseTo(2.952, 2);
    expect(out.actionSpectrum.pearsonR).toBeGreaterThan(0.95);
    expect(out.actionSpectrum.mechanisticRegime).toBe(
      "bandgap_or_molecular_photocatalysis",
    );
    expect(out.actionSpectrum.svg).toContain("<svg");
  });

  it("5. audit_literature_conflicts_and_si detects cross-paper mechanistic divergence, retraction contamination, HRMS >5 ppm failures, and double-blind leaks", async () => {
    const localSiPaper = makeFixturePaper({
      id: "paper-si-dff",
      title: "Aerobic Oxidation of HMF to DFF Supporting Information",
      doi: "10.1021/acscatal.5c00101",
      folderID: "folder-hmf",
      pageCount: 2,
    });
    seedPaperPagesCache(localSiPaper, [
      {
        pageNumber: 1,
        text: "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.31 (s, 2H). 13C NMR (100 MHz, CDCl3) δ 179.2, 154.1, 119.3. HRMS (ESI) m/z calcd for C6H5O3 [M+H]+ 125.0233, found 125.0249.",
      },
    ]);

    const { run } = createTestRunner({
      papers: [localSiPaper],
      skillId: "lookup",
    });

    // 5a. Audit local cached paper SI (passes 1H/13C NMR, HRMS error = 12.8 ppm > 5.0 ppm -> fails 5-ppm gate!)
    const localAudit = JSON.parse(
      await run(
        toolCall("audit_literature_conflicts_and_si", {
          paperId: "paper-si-dff",
          manuscriptSnippets: [
            "This study was conducted at Tsinghua University supported by NSFC Grant No. 22470001.",
          ],
          hrmsMaxPpmTolerance: 5.0,
        }),
      ),
    );
    expect(localAudit.ok).toBe(true);
    expect(localAudit.extractedFingerprintCount).toBe(1);
    expect(localAudit.complianceReport.failingHrmsCompounds).toHaveLength(1);
    expect(localAudit.complianceReport.failingHrmsCompounds[0].absPpmError).toBeGreaterThan(
      5.0,
    );
    expect(localAudit.complianceReport.doubleBlindLeakCount).toBeGreaterThanOrEqual(2);
    expect(localAudit.complianceReport.verdict).toBe("critical_blockers");

    // 5b. Multi-paper mechanistic conflict + yield outlier + retraction contamination
    const conflictAudit = JSON.parse(
      await run(
        toolCall("audit_literature_conflicts_and_si", {
          papers: [
            {
              sourceRef: "[#1]",
              title: "Singlet Oxygen Mediated HMF Oxidation",
              doi: "10.1021/jacs.4c00001",
              year: 2024,
              text: "EPR trapping confirmed singlet oxygen (1O2) is the key reactive oxygen species. Reaction in water at 80 °C for 4 h gave 90% yield.",
            },
            {
              sourceRef: "[#2]",
              title: "Superoxide Radical Pathway over Ru/CeO2",
              doi: "10.1021/jacs.4c00002",
              year: 2024,
              text: "DMPO spin trapping proved superoxide radical (O2•-) is the dominant active species. Reaction in water at 82 °C for 4 h gave 92% yield.",
            },
            {
              sourceRef: "[#3]",
              title: "Cooperative Aerobic HMF Oxidation",
              doi: "10.1021/jacs.4c00003",
              year: 2023,
              text: "Superoxide radical (O2•-) governs oxidation. Reaction in water at 80 °C for 4 h gave 89% yield.",
            },
            {
              sourceRef: "[#4]",
              title: "RETRACTED: Room-Temperature Quantitative HMF Oxidation",
              doi: "10.1002/anie.202299999",
              year: 2022,
              isRetracted: true,
              text: "Hydroxyl radical (•OH) drives oxidation. Reaction in water at 25 °C for 1 h gave 35% yield.",
            },
          ],
        }),
      ),
    );
    expect(conflictAudit.ok).toBe(true);
    expect(conflictAudit.conflictReport.hasConflicts).toBe(true);
    expect(conflictAudit.conflictReport.hasRetractionContamination).toBe(true);
    expect(conflictAudit.conflictReport.overallVerdict).toBe(
      "retraction_contaminated",
    );
    expect(conflictAudit.conflictReport.contestedCount).toBeGreaterThanOrEqual(1);
    expect(conflictAudit.conflictReport.outlierCount).toBeGreaterThanOrEqual(1);
    expect(conflictAudit.complianceReport.retractedCitationCount).toBe(1);
  });

  it("6. export_fair_rocrate_provenance packages W3C RO-Crate 1.1 JSON-LD, SHA256SUMS.txt, and Merkle digest with tamper-evident integrity verification", async () => {
    const projectPaper = makeFixturePaper({
      id: "paper-fair-1",
      title: "Selective Oxidation of HMF to DFF over CuOx/CeO2",
      doi: "10.1021/acscatal.4c05555",
      folderID: "folder-hmf",
      pageCount: 2,
    });
    seedPaperPagesCache(projectPaper, [
      {
        pageNumber: 1,
        text: [
          "Table 1. Catalytic screening of HMF oxidation",
          "| Entry | Substrate | Product | Catalyst | Solvent | Temp (°C) | Yield |",
          "| 1 | HMF | DFF | CuOx/CeO2 | water | 80 | 95% |",
          "| 2 | HMF | DFF | CuOx | toluene | 90 | 72% |",
          "Reaction in water at 80 °C for 4 h afforded 95% yield of DFF.",
        ].join("\n"),
      },
      {
        pageNumber: 2,
        text: "DFF: 1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.31 (s, 2H). 13C NMR (100 MHz, CDCl3) δ 179.2, 154.1, 119.3. HRMS (ESI) m/z calcd for C6H5O3 [M+H]+ 125.0233, found 125.0235.",
      },
    ]);

    const { run } = createTestRunner({
      papers: [projectPaper],
      skillId: "lookup",
    });

    const fixedIso = "2026-12-17T15:00:00.000Z";
    const crate1 = JSON.parse(
      await run(
        toolCall("export_fair_rocrate_provenance", {
          topicQuery: "HMF selective oxidation to DFF",
          createdAtIso: fixedIso,
        }),
      ),
    );
    const crate2 = JSON.parse(
      await run(
        toolCall("export_fair_rocrate_provenance", {
          topicQuery: "HMF selective oxidation to DFF",
          createdAtIso: fixedIso,
        }),
      ),
    );

    expect(crate1.ok).toBe(true);
    expect(crate1.conformsTo).toBe("https://w3id.org/ro/crate/1.1");
    expect(crate1.rootMerkleSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(crate1.rootMerkleSha256).toBe(crate2.rootMerkleSha256);
    expect(crate1.integrity).toEqual({
      valid: true,
      checkedCount: 5,
      tamperedFiles: [],
    });
    expect(crate1.summary.citationCount).toBe(1);
    expect(crate1.summary.reconstructedTableCount).toBeGreaterThanOrEqual(1);
    expect(crate1.summary.recognizedChemicalCount).toBeGreaterThanOrEqual(2);
    expect(crate1.summary.spectralFingerprintCount).toBe(1);
    expect(crate1.sha256SumsText).toContain("ro-crate-metadata.json");
    expect(crate1.roCrateMetadataJsonLd["@context"]).toBe(
      "https://w3id.org/ro/crate/1.1/context",
    );

    // Independent RFC 6234 SHA-256 verification & 1-byte tamper detection
    expect(verifyFairRoCrateBundleIntegrity({ files: crate1.files }).valid).toBe(
      true,
    );
    const tamperedFiles = {
      ...crate1.files,
      "datapackage-artifacts/literature-evidence.json":
        crate1.files["datapackage-artifacts/literature-evidence.json"] + " ",
    };
    const tamperedCheck = verifyFairRoCrateBundleIntegrity({
      files: tamperedFiles,
    });
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.tamperedFiles).toContain(
      "datapackage-artifacts/literature-evidence.json",
    );
  });

  it("matches all 6 chat-tools-audit smoke payloads and regex receipts", async () => {
    const { run } = createTestRunner({ mode: "readOnly", skillId: "project" });

    const r1 = await run(
      toolCall("compute_kinetics_and_gibbs", {
        points: [
          { temperatureK: 300, rateConstant: 0.012 },
          { temperatureK: 320, rateConstant: 0.048 },
          { temperatureK: 340, rateConstant: 0.165 },
        ],
      }),
    );
    expect(r1).toMatch(/activationEnergy|deltaH|Eyring|Arrhenius/i);

    const r2 = await run(
      toolCall("simulate_hrms_and_deconvolve", {
        formula: "C6H4O3",
        adduct: "[M+H]+",
      }),
    );
    expect(r2).toMatch(/125\.02/);

    const r3 = await run(
      toolCall("compute_stoichiometry_and_green_metrics", {
        solvent: "water",
        limitingSubstrateMmol: 1,
        reagents: [
          {
            name: "HMF",
            role: "limiting_substrate",
            phase: "solid",
            molecularWeightGPerMol: 126.11,
            equivalents: 1,
          },
        ],
      }),
    );
    expect(r3).toMatch(/126\.1|recommended|HMF/i);

    const r4 = await run(
      toolCall("evaluate_electro_and_photocatalysis", {
        wavelengthNm: 420,
        irradianceMwPerCm2: 10,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 3600,
        productMmol: 0.05,
        electronsPerMolecule: 2,
      }),
    );
    expect(r4).toMatch(/aqyPercent|photon/i);

    const r5 = await run(
      toolCall("audit_literature_conflicts_and_si", {
        text: "Compound A: 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H). 13C NMR (100 MHz, CDCl3) delta 179.2.",
      }),
    );
    expect(r5).toMatch(/readinessScore|nmr|compliance|conflict/i);

    const r6 = await run(
      toolCall("export_fair_rocrate_provenance", {
        topicQuery: "HMF oxidation",
      }),
    );
    expect(r6).toMatch(/ro-crate|sha256|SHA256/i);

    const r7List = await run(toolCall("run_scientific_suite_engine", {}));
    expect(r7List).toMatch(/"totalCatalogEngines":\s*128/);

    const r7Compute = await run(
      toolCall("run_scientific_suite_engine", {
        action: "compute",
        engineId: "casRegistryValidator",
        functionName: "validateCasNumber",
        args: ["50-78-2"],
        exportFormat: "markdown",
      }),
    );
    expect(r7Compute).toMatch(/50-78-2|"valid":\s*true/);
    expect(r7Compute).toMatch(/formattedReport/);

    const r7Recommend = await run(
      toolCall("run_scientific_suite_engine", {
        action: "recommend",
        query: "XRD Scherrer 晶粒尺寸",
      }),
    );
    expect(r7Recommend).toMatch(/xrdScherrerWilliamsonHall/);

    const r8Corpus = await run(
      toolCall("synthesize_literature_corpus", {
        text: "Water (CAS 7732-18-5) and Density Functional Theory (DFT) under NSFC 22372001.",
      }),
    );
    expect(r8Corpus).toMatch(/7732-18-5|DFT/);
  });
});
