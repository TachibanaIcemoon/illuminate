import { describe, expect, it } from "vitest";
import {
  auditHrmsMeasurement,
  computeAdductIonMass,
  computeMolarMass,
  computeMonoisotopicMass,
  formatExperimentalParagraph,
  formatHillFormula,
  parseMolecularFormula,
} from "./acsExperimentalProseFormatter.js";

describe("acsExperimentalProseFormatter", () => {
  it("formats a complete synthesis and full spectroscopic characterization in J. Org. Chem. and RSC prose + LaTeX", () => {
    const result = formatExperimentalParagraph({
      titleCompound: "(S)-Methyl 2-Acetamido-3-(4-(trifluoromethyl)phenyl)propanoate",
      compoundLabel: "3a",
      molecularFormula: "C13H14F3NO3",
      reactionVessel: "an oven-dried 25 mL Schlenk tube",
      atmosphere: "N2",
      reagents: [
        {
          name: "methyl (S)-2-acetamidoacrylate",
          massMg: 143.1,
          mmol: 1.0,
          equivalents: 1.0,
          isLimiting: true,
        },
        {
          name: "1-iodo-4-(trifluoromethyl)benzene",
          massMg: 326.4,
          volumeUl: 176,
          mmol: 1.2,
          equivalents: 1.2,
        },
        {
          name: "Pd(OAc)2",
          role: "catalyst",
          massMg: 11.2,
          mmol: 0.05,
          molPercent: 5,
        },
      ],
      solvent: { name: "DMF", volumeMl: 4.0, anhydrous: true },
      temperature: 80,
      time: { hours: 12 },
      workup: {
        coolToRt: true,
        quenchWith: "saturated aqueous NH4Cl (10 mL)",
        extractionSolvent: "EtOAc",
        extractionVolumes: "3 × 15 mL",
        washWith: ["brine (20 mL)"],
        dryingAgent: "Na2SO4",
        concentratedInVacuo: true,
      },
      purification: {
        method: "flash column chromatography",
        stationaryPhase: "silica gel",
        eluent: "hexanes/EtOAc, 2:1",
      },
      rf: { value: 0.38, eluent: "hexanes/EtOAc, 2:1" },
      appearance: "white crystalline solid",
      yield: { massMg: 254.5, percent: 88 },
      mp: { lowC: 142, highC: 143 },
      opticalRotation: {
        value: 45.2,
        temperatureC: 20,
        concentrationGPer100Ml: 1.0,
        solvent: "CHCl3",
      },
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        // Intentionally unsorted to verify deterministic descending delta sort
        peaks: [
          { shift: 1.99, multiplicity: "s", integration: 3 },
          { shift: 7.55, multiplicity: "d", jHz: [8.1], integration: 2 },
          { shift: 3.74, multiplicity: "s", integration: 3 },
          { shift: 4.91, multiplicity: "dt", jHz: [7.6, 5.8], integration: 1 },
          { shift: [3.12, 3.24], multiplicity: "m", integration: 2 },
          { shift: 6.02, multiplicity: "d", jHz: [7.6], integration: 1, assignment: "NH" },
          { shift: 7.25, multiplicity: "d", jHz: [8.0], integration: 2 },
        ],
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        peaks: [
          171.8,
          169.7,
          140.1,
          129.7,
          { shift: 129.4, multiplicity: "q", jHz: [{ value: 32.5, nucleus: "CF" }] },
          { shift: 125.5, multiplicity: "q", jHz: [{ value: 3.8, nucleus: "CF" }] },
          { shift: 124.1, multiplicity: "q", jHz: [{ value: 272.1, nucleus: "CF" }] },
          53.0,
          52.5,
          37.8,
          23.1,
        ],
      },
      f19Nmr: {
        frequencyMhz: 376,
        solvent: "CDCl3",
        peaks: [{ shift: -62.5, multiplicity: "s", integration: 3 }],
      },
      ir: {
        technique: "ATR",
        bandsCm1: [1652, 3284, 1324, 1741, 1118],
      },
      hrms: {
        ionization: "ESI-TOF",
        adduct: "[M + H]+",
        foundMz: 290.1001,
      },
    });

    expect(result.audit.isPublicationReady).toBe(true);
    expect(result.audit.zeroFabricationVerified).toBe(true);
    expect(result.audit.errors).toEqual([]);
    expect(result.audit.hrmsAudit?.within5Ppm).toBe(true);
    expect(result.audit.hrmsAudit?.calcdMz).toBeCloseTo(290.0999, 4);

    // ACS J. Org. Chem. house conventions
    expect(result.jocText).toContain(
      "(S)-Methyl 2-Acetamido-3-(4-(trifluoromethyl)phenyl)propanoate (3a).",
    );
    expect(result.jocText).toContain("Pd(OAc)2 (11.2 mg, 0.05 mmol, 5 mol %)");
    expect(result.jocText).toContain("in anhydrous DMF (4 mL). The reaction mixture was stirred at 80 °C for 12 h.");
    expect(result.jocText).toContain(
      "Purification by flash column chromatography on silica gel (hexanes/EtOAc, 2:1) afforded 3a (254.5 mg, 88%) as a white crystalline solid.",
    );
    expect(result.jocText).toContain("mp 142–143 °C; Rf = 0.38 (hexanes/EtOAc, 2:1); [α]D20 +45.2 (c 1.00, CHCl3)");
    expect(result.jocText).toContain(
      "1H NMR (400 MHz, CDCl3) δ 7.55 (d, J = 8.1 Hz, 2H), 7.25 (d, J = 8.0 Hz, 2H), 6.02 (d, J = 7.6 Hz, 1H, NH), 4.91 (dt, J = 7.6, 5.8 Hz, 1H), 3.74 (s, 3H), 3.24–3.12 (m, 2H), 1.99 (s, 3H)",
    );
    expect(result.jocText).toContain(
      "13C{1H} NMR (101 MHz, CDCl3) δ 171.8, 169.7, 140.1, 129.7, 129.4 (q, JCF = 32.5 Hz)",
    );
    expect(result.jocText).toContain("19F NMR (376 MHz, CDCl3) δ −62.5 (s, 3F)");
    expect(result.jocText).toContain("IR (ATR): 3284, 1741, 1652, 1324, 1118 cm−1");
    expect(result.jocText).toContain(
      "HRMS (ESI-TOF) m/z: [M + H]+ Calcd for C13H15F3NO3 290.0999; Found 290.1001.",
    );

    // RSC house conventions (no Oxford comma, mol%, Rf without '=', c in solvent, nu_max, delta_H integration-first, 'requires')
    expect(result.rscText).toContain("Pd(OAc)2 (11.2 mg, 0.05 mmol, 5 mol%)");
    expect(result.rscText).toContain("cooled to room temperature");
    expect(result.rscText).toContain("concentrated in vacuo");
    expect(result.rscText).toContain("Rf 0.38 (hexanes–EtOAc, 2:1)");
    expect(result.rscText).toContain("[α]D20 +45.2 (c 1.00 in CHCl3)");
    expect(result.rscText).toContain("νmax(ATR)/cm−1 3284, 1741, 1652, 1324, 1118");
    expect(result.rscText).toContain(
      "δH (400 MHz; CDCl3) 7.55 (2H, d, J 8.1 Hz), 7.25 (2H, d, J 8.0 Hz)",
    );
    expect(result.rscText).toContain("δF (376 MHz; CDCl3) −62.5 (3F, s)");
    expect(result.rscText).toContain(
      "HRMS (ESI-TOF) m/z: found 290.1001; C13H15F3NO3+ ([M + H]+) requires 290.0999.",
    );

    // LaTeX typography & chemical subscripts
    expect(result.jocLatex).toContain(
      "\\textbf{(S)-Methyl 2-Acetamido-3-(4-(trifluoromethyl)phenyl)propanoate (3a).}",
    );
    expect(result.jocLatex).toContain("$[\\alpha]_{\\mathrm{D}}^{20}$ +45.2 (\\textit{c} 1.00, CHCl$_{3}$)");
    expect(result.jocLatex).toContain("$^{13}$C\\{$^{1}$H\\} NMR (101~MHz, CDCl$_{3}$)");
    expect(result.jocLatex).toContain("$-62.5$ (s, 3F)");
    expect(result.jocLatex).toContain("C$_{13}$H$_{15}$F$_{3}$NO$_{3}$");
    expect(result.rscLatex).toContain("$\\nu_{\\max}$(ATR)/cm$^{-1}$");
    expect(result.rscLatex).toContain("C$_{13}$H$_{15}$F$_{3}$NO$_{3}$$^{+}$ ([M + H]$^{+}$) requires 290.0999.");
  });

  it("enforces strict zero-fabrication on sparse inputs without inventing conditions or spectra", () => {
    const result = formatExperimentalParagraph({
      titleCompound: "4-Methoxybenzamide",
      compoundLabel: "5c",
      generalProcedureRef: "General Procedure B",
      scale: { mmol: 0.5 },
      appearance: "off-white solid",
      yield: { massMg: 64.2 },
      h1Nmr: {
        frequencyMhz: 500,
        solvent: "DMSO-d6",
        peaks: [
          { shift: 7.85, multiplicity: "d", jHz: [8.8], integration: 2 },
          { shift: 6.97, multiplicity: "d", jHz: [8.8], integration: 2 },
          { shift: 3.80, multiplicity: "s", integration: 3 },
        ],
      },
    });

    // Must NOT fabricate any missing conditions, workup, purification, mp, Rf, 13C, IR, HRMS, or % yield
    expect(result.jocText).not.toMatch(/stirred|°C|quenched|extracted|chromatography|mp |Rf|13C|19F|IR|HRMS|%|\[α\]/);
    expect(result.jocText).toBe(
      "4-Methoxybenzamide (5c). Prepared according to General Procedure B on a 0.50 mmol scale. This afforded 5c (64.2 mg) as an off-white solid. 1H NMR (500 MHz, DMSO-d6) δ 7.85 (d, J = 8.8 Hz, 2H), 6.97 (d, J = 8.8 Hz, 2H), 3.80 (s, 3H).",
    );
    expect(result.jocLatex).toContain("DMSO-\\textit{d}$_{6}$");

    expect(result.includedFields).toEqual([
      "titleCompound",
      "compoundLabel",
      "generalProcedureRef",
      "scale",
      "appearance",
      "yield",
      "h1Nmr",
    ]);
    expect(result.omittedFields).toContain("temperature");
    expect(result.omittedFields).toContain("time");
    expect(result.omittedFields).toContain("mp");
    expect(result.omittedFields).toContain("c13Nmr");
    expect(result.omittedFields).toContain("hrms");

    // Audit properly flags missing required characterization for a solid new compound
    expect(result.audit.isPublicationReady).toBe(false);
    expect(result.audit.warnings.some((w) => w.includes("percentage (%) yield"))).toBe(true);
    expect(result.audit.warnings.some((w) => w.includes("missing melting point"))).toBe(true);
    expect(result.audit.warnings.some((w) => w.includes("Missing 13C NMR"))).toBe(true);
    expect(result.audit.warnings.some((w) => w.includes("Missing HRMS"))).toBe(true);
  });

  it("parses complex formulas, formats IUPAC Hill order, and computes electron-corrected adduct ion m/z", () => {
    // Parenthesized organosilicon hexamethyldisilazane: ((CH3)3Si)2NH -> C6H19NSi2
    const hmds = parseMolecularFormula("((CH3)3Si)2NH");
    expect(hmds).toEqual({ C: 6, H: 19, Si: 2, N: 1 });
    expect(formatHillFormula(hmds)).toBe("C6H19NSi2");

    // Inorganic salt without carbon uses purely alphabetical Hill ordering
    const na2so4 = parseMolecularFormula("Na2SO4");
    expect(formatHillFormula(na2so4)).toBe("Na2O4S");

    // Hydrate/hydrochloride dot adduct + isotope label
    const labeledSalt = parseMolecularFormula("[13C]C9H15N·HCl");
    expect(labeledSalt).toEqual({ "13C": 1, C: 9, H: 16, N: 1, Cl: 1 });
    expect(formatHillFormula(labeledSalt)).toBe("C9[13C]H16ClN");

    // Ethyl 4-cyanobenzoate: C10H9NO2 -> neutral monoisotopic = 175.063329 Da
    const neutralMass = computeMonoisotopicMass("C10H9NO2");
    expect(neutralMass).toBeCloseTo(175.063329, 5);

    const mPlusH = computeAdductIonMass("C10H9NO2", "[M + H]+");
    expect(mPlusH.ionHillFormula).toBe("C10H10NO2");
    // 175.063329 + 1.007825 - 0.000549 = 176.070605
    expect(mPlusH.exactIonMz).toBeCloseTo(176.070605, 5);

    const mPlusNa = computeAdductIonMass("C10H9NO2", "[M + Na]+");
    expect(mPlusNa.ionHillFormula).toBe("C10H9NNaO2");
    expect(mPlusNa.exactIonMz).toBeCloseTo(198.052549, 5);

    const mMinusH = computeAdductIonMass("C10H9NO2", "[M - H]-");
    expect(mMinusH.ionHillFormula).toBe("C10H8NO2");
    // 175.063329 - 1.007825 + 0.000549 = 174.056052
    expect(mMinusH.exactIonMz).toBeCloseTo(174.056052, 5);

    // EI radical cation [M]+ subtracts 1 electron rest mass
    const radicalCation = computeAdductIonMass("C10H9NO2", "[M]+");
    expect(radicalCation.exactIonMz).toBeCloseTo(175.063329 - 0.0005486, 5);

    // Doubly charged [M + 2H]2+
    const doublyCharged = computeAdductIonMass("C10H9NO2", "[M + 2H]2+");
    expect(doublyCharged.charge).toBe(2);
    expect(doublyCharged.exactIonMz).toBeCloseTo((175.063329 + 2 * 1.00727647) / 2, 5);
  });

  it("audits HRMS measurements accurately at the exact 5.0 ppm boundary and flags >5 ppm or calcd mismatches", () => {
    // Exact +5.00 ppm boundary (200.0010 vs 200.0000) must pass cleanly without IEEE-754 float drift
    const exactBoundaryPass = auditHrmsMeasurement({
      ionization: "ESI",
      adduct: "[M + H]+",
      calcdMz: 200.0,
      foundMz: 200.001,
    });
    expect(exactBoundaryPass.ppmError).toBe(5.0);
    expect(exactBoundaryPass.within5Ppm).toBe(true);
    expect(exactBoundaryPass.status).toBe("pass");

    // +5.50 ppm (200.0011 vs 200.0000) must fail
    const overLimitFail = auditHrmsMeasurement({
      ionization: "ESI",
      adduct: "[M + H]+",
      calcdMz: 200.0,
      foundMz: 200.0011,
    });
    expect(overLimitFail.ppmError).toBe(5.5);
    expect(overLimitFail.within5Ppm).toBe(false);
    expect(overLimitFail.status).toBe("fail");

    // User supplied calcdMz that forgot electron mass / miscalculated neutral + H (off by >0.0006 Da)
    const calcdMismatch = auditHrmsMeasurement(
      {
        ionization: "ESI",
        adduct: "[M + Na]+",
        // True [C10H9NO2 + Na]+ is 198.0525; user erroneously supplied 198.0540
        calcdMz: 198.054,
        foundMz: 198.0542,
      },
      "C10H9NO2",
    );
    expect(calcdMismatch.within5Ppm).toBe(true);
    expect(calcdMismatch.status).toBe("calcd_mismatch");
    expect(calcdMismatch.messages.some((m) => m.includes("differs from exact IUPAC ion m/z"))).toBe(true);
  });

  it("formats negative specific optical rotation and cryogenic reaction temperatures with proper minus typography", () => {
    const result = formatExperimentalParagraph({
      titleCompound: "(R)-1-Phenylethanol",
      compoundLabel: "2b",
      molecularFormula: "C8H10O",
      reagents: [{ name: "acetophenone", massMg: 120.2, mmol: 1.0 }],
      solvent: "THF (5 mL)",
      temperature: -78,
      time: { minutes: 45 },
      appearance: "colorless liquid",
      yield: { massMg: 112.4, percent: 92 },
      opticalRotation: {
        value: -43.6,
        temperatureC: 25,
        concentrationGPer100Ml: 1.25,
        solvent: "MeOH",
      },
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        peaks: [
          { shift: [7.26, 7.39], multiplicity: "m", integration: 5 },
          { shift: 4.89, multiplicity: "q", jHz: [6.5], integration: 1 },
          { shift: 1.85, multiplicity: "br s", integration: 1 },
          { shift: 1.49, multiplicity: "d", jHz: [6.5], integration: 3 },
        ],
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        peaks: [145.8, 128.5, 127.5, 125.4, 70.4, 25.2],
      },
      hrms: {
        ionization: "EI",
        adduct: "[M]+",
        foundMz: 122.0725,
      },
    });

    expect(result.jocText).toContain("stirred at −78 °C for 45 min.");
    expect(result.jocLatex).toContain("stirred at $-78$~$^\\circ$C for 45~min.");
    expect(result.jocText).toContain("[α]D25 −43.6 (c 1.25, MeOH)");
    expect(result.jocLatex).toContain("$[\\alpha]_{\\mathrm{D}}^{25}$ $-43.6$ (\\textit{c} 1.25, MeOH)");
    expect(result.rscText).toContain("[α]D25 −43.6 (c 1.25 in MeOH)");
    // Multiplet range [7.26, 7.39] normalized high-to-low
    expect(result.jocText).toContain("7.39–7.26 (m, 5H)");
    expect(result.jocLatex).toContain("7.39--7.26 (m, 5H)");
    expect(result.audit.isPublicationReady).toBe(true);
  });

  it("retains 2 decimal places on colliding 13C NMR resonances while formatting separated peaks to 1 decimal place", () => {
    const result = formatExperimentalParagraph({
      titleCompound: "Biphenyl-4-carbonitrile",
      molecularFormula: "C13H9N",
      appearance: "white solid",
      yield: { massMg: 165.0, percent: 92 },
      mp: { lowC: 86, highC: 87 },
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        peaks: [{ shift: [7.4, 7.75], multiplicity: "m", integration: 9 }],
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        // 128.44 and 128.38 both round to 128.4 at 1 decimal -> must auto-expand to 2 decimals!
        peaks: [145.68, 139.19, 132.61, 129.12, 128.44, 128.38, 127.74, 127.25, 118.96, 110.91],
      },
      hrms: {
        ionization: "EI",
        adduct: "[M]+",
        foundMz: 179.073,
      },
    });

    expect(result.jocText).toContain(
      "13C{1H} NMR (101 MHz, CDCl3) δ 145.7, 139.2, 132.6, 129.1, 128.44, 128.38, 127.7, 127.3, 119.0, 110.9",
    );
  });

  it("cross-audits stoichiometric % yield using macroscopic molar mass for brominated products and flags >100% yields", () => {
    // Methyl 4-bromobenzoate: C8H7BrO2
    // Monoisotopic mass = 213.9629 Da, whereas macroscopic molar mass = 215.045 g/mol
    expect(computeMolarMass("C8H7BrO2")).toBeCloseTo(215.045, 2);

    const mismatchResult = formatExperimentalParagraph({
      titleCompound: "Methyl 4-Bromobenzoate",
      molecularFormula: "C8H7BrO2",
      scale: { mmol: 1.0 },
      appearance: "white solid",
      // 172.0 mg on 1.00 mmol scale = 80.0%, but user erroneously typed 94%
      yield: { massMg: 172.0, percent: 94 },
      mp: { lowC: 79, highC: 80 },
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        peaks: [
          { shift: 7.9, multiplicity: "d", jHz: [8.5], integration: 2 },
          { shift: 7.58, multiplicity: "d", jHz: [8.5], integration: 2 },
          { shift: 3.92, multiplicity: "s", integration: 3 },
        ],
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        peaks: [166.4, 131.7, 131.2, 129.0, 128.1, 52.3],
      },
      hrms: {
        ionization: "EI",
        adduct: "[M]+",
        foundMz: 213.9625,
      },
    });

    expect(mismatchResult.audit.yieldAudit?.calculatedPercent).toBeCloseTo(80.0, 1);
    expect(mismatchResult.audit.yieldAudit?.within1Percent).toBe(false);
    expect(
      mismatchResult.audit.warnings.some((w) => w.includes("differs from stoichiometric yield")),
    ).toBe(true);

    // Impossible >100% isolated mass flags a hard error
    const impossibleYield = formatExperimentalParagraph({
      titleCompound: "Methyl 4-Bromobenzoate",
      molecularFormula: "C8H7BrO2",
      scale: { mmol: 1.0 },
      appearance: "white solid",
      yield: { massMg: 235.0, percent: 109 },
      mp: { lowC: 79, highC: 80 },
      h1Nmr: { frequencyMhz: 400, solvent: "CDCl3", peaks: [{ shift: 3.92, integration: 7 }] },
      c13Nmr: { frequencyMhz: 101, solvent: "CDCl3", peaks: [166.4] },
      hrms: { ionization: "EI", adduct: "[M]+", foundMz: 213.9625 },
    });

    expect(impossibleYield.audit.isPublicationReady).toBe(false);
    expect(
      impossibleYield.audit.errors.some((e) => e.includes("exceeds 100% theoretical yield")),
    ).toBe(true);
  });

  it("audits invalid Rf, inverted or wide melting points, proton integration mismatches, and missing 19F NMR", () => {
    const flagged = formatExperimentalParagraph({
      titleCompound: "4-Fluorobenzoic Acid",
      molecularFormula: "C7H5FO2",
      appearance: "white solid",
      yield: { massMg: 120, percent: 86 },
      rf: { value: 1.24, eluent: "EtOAc" },
      mp: { lowC: 186, highC: 182 },
      // Only 4H integrated (exchangeable COOH omitted without matching 5H formula)
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        peaks: [
          { shift: 8.12, multiplicity: "dd", jHz: [8.8, 5.4], integration: 2 },
          { shift: 7.15, multiplicity: "t", jHz: [8.6], integration: 2 },
        ],
      },
      // 8 signals reported for a 7-carbon formula
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        peaks: [171.2, 167.5, 165.0, 132.9, 125.4, 116.0, 115.8, 40.1],
      },
      // HRMS off by >5 ppm
      hrms: {
        ionization: "ESI",
        adduct: "[M - H]-",
        foundMz: 139.025,
      },
    });

    expect(flagged.audit.isPublicationReady).toBe(false);
    expect(flagged.audit.errors.some((e) => e.includes("Invalid TLC Rf value"))).toBe(true);
    expect(flagged.audit.errors.some((e) => e.includes("Invalid melting point range"))).toBe(true);
    expect(flagged.audit.errors.some((e) => e.includes("HRMS 5 ppm audit failed"))).toBe(true);
    expect(flagged.audit.warnings.some((w) => w.includes("19F NMR reporting is recommended"))).toBe(true);
    expect(flagged.audit.warnings.some((w) => w.includes("integrated proton sum (4H)"))).toBe(true);
    expect(flagged.audit.warnings.some((w) => w.includes("13C NMR signal count (8) exceeds"))).toBe(true);

    // Wide mp WITH decomposition does not trigger a purity warning
    const decompSolid = formatExperimentalParagraph({
      titleCompound: "2-Aminoterephthalic Acid",
      molecularFormula: "C8H7NO4",
      appearance: "yellow solid",
      yield: { massMg: 90, percent: 83 },
      mp: { lowC: 320, highC: 326, decomposed: true },
      h1Nmr: { frequencyMhz: 400, solvent: "DMSO-d6", peaks: [{ shift: 7.5, integration: 7 }] },
      c13Nmr: { frequencyMhz: 101, solvent: "DMSO-d6", peaks: [168.0, 167.2, 150.8] },
      hrms: { ionization: "ESI", adduct: "[M - H]-", foundMz: 180.0302 },
    });
    expect(decompSolid.jocText).toContain("mp 320–326 °C dec");
    expect(decompSolid.rscText).toContain("mp 320–326 °C (decomp.)");
    expect(decompSolid.audit.warnings.some((w) => w.includes("Wide melting point range"))).toBe(false);
  });

  it("throws descriptive errors on missing titleCompound, malformed chemical formulas, or impossible neutral-loss adducts", () => {
    expect(() => formatExperimentalParagraph({ titleCompound: "   " })).toThrow(
      /titleCompound is required/,
    );
    expect(() => parseMolecularFormula("C10(H9NO2")).toThrow(/Unclosed parenthesis/);
    expect(() => parseMolecularFormula("C10Hq2")).toThrow(/Unknown chemical element/);
    expect(() => computeAdductIonMass("C10H8", "[M - H2O + H]+")).toThrow(
      /removes more "O" atoms than present/,
    );
  });
});
