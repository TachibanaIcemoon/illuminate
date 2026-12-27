import { describe, expect, it } from "vitest";
import {
  foldChemicalSubSupToAscii,
  formatChemicalSubSupUnicode,
  tokenizeScientificRichText,
  type ScientificTextToken,
} from "./chemicalFormulaTypography.js";

const t = (value: string): ScientificTextToken => ({ kind: "text", value });
const b = (value: string): ScientificTextToken => ({ kind: "sub", value });
const p = (value: string): ScientificTextToken => ({ kind: "sup", value });
const fmt = formatChemicalSubSupUnicode;

function expectUntouched(input: string): void {
  expect(tokenizeScientificRichText(input)).toEqual([t(input)]);
  expect(fmt(input)).toBe(input);
}

describe("chemicalFormulaTypography — basics", () => {
  it("returns [] for empty input and a single text token for plain prose", () => {
    expect(tokenizeScientificRichText("")).toEqual([]);
    expect(fmt("")).toBe("");
    expectUntouched("Selective oxidation of HMF over supported gold catalysts");
  });

  it("merges adjacent text tokens and preserves the raw text when concatenated", () => {
    const input = "Au-Pd/TiO2 and Fe3O4@SiO2 in CDCl3 (1H NMR, 400 MHz), Cu2+ at 1630 cm-1.";
    const tokens = tokenizeScientificRichText(input);
    expect(tokens.map((x) => x.value).join("")).toBe(input);
    for (let i = 1; i < tokens.length; i++) {
      expect(tokens[i - 1]?.kind === "text" && tokens[i]?.kind === "text").toBe(false);
    }
  });

  it("folds Unicode sub/superscripts back to ASCII", () => {
    expect(foldChemicalSubSupToAscii("")).toBe("");
    expect(foldChemicalSubSupToAscii("CO₂ / Fe³⁺ / SO₄²⁻ / cm⁻¹")).toBe("CO2 / Fe3+ / SO42- / cm-1");
  });

  it("is idempotent", () => {
    const input = "ZnIn2S4/CuCo2O4, Ce3+/Ce4+, 13C{1H} NMR (CDCl3), 125 m2 g-1";
    expect(fmt(fmt(input))).toBe(fmt(input));
  });
});

describe("chemicalFormulaTypography — catalysts & materials", () => {
  it("subscripts supported catalysts", () => {
    expect(tokenizeScientificRichText("Au-Pd/TiO2")).toEqual([t("Au-Pd/TiO"), b("2")]);
    expect(fmt("Au-Pd/TiO2 catalyst")).toBe("Au-Pd/TiO₂ catalyst");
  });

  it("handles heterojunctions, g-C3N4 and spinels", () => {
    expect(fmt("ZnIn2S4/CuCo2O4")).toBe("ZnIn₂S₄/CuCo₂O₄");
    expect(tokenizeScientificRichText("g-C3N4")).toEqual([t("g-C"), b("3"), t("N"), b("4")]);
    expect(fmt("Fe3O4 nanoparticles")).toBe("Fe₃O₄ nanoparticles");
    expect(fmt("Fe3O4@SiO2 core-shell")).toBe("Fe₃O₄@SiO₂ core-shell");
  });

  it("formats common oxides, salts, acids and perovskites", () => {
    expect(fmt("Al2O3, CeO2, V2O5, MoS2, CsPbBr3, LiFePO4, NaBH4")).toBe(
      "Al₂O₃, CeO₂, V₂O₅, MoS₂, CsPbBr₃, LiFePO₄, NaBH₄",
    );
    expect(fmt("K2CO3, Cs2CO3, H2SO4, HNO3, KMnO4, K2Cr2O7, CH2Cl2")).toBe(
      "K₂CO₃, Cs₂CO₃, H₂SO₄, HNO₃, KMnO₄, K₂Cr₂O₇, CH₂Cl₂",
    );
    expect(fmt("MAPbI3 and FAPbI3")).toBe("MAPbI₃ and FAPbI₃");
  });

  it("formats homonuclear molecules but not lone atom labels", () => {
    expect(fmt("under H2, O2 or N2 with Cl2, I2, O3, P4, S8 and C60")).toBe(
      "under H₂, O₂ or N₂ with Cl₂, I₂, O₃, P₄, S₈ and C₆₀",
    );
    expectUntouched("the C2 and N1 positions of P25 and Pt1 sites");
  });

  it("formats coordination complexes and ligands", () => {
    expect(fmt("Pd(PPh3)4")).toBe("Pd(PPh₃)₄");
    expect(fmt("PdCl2(dppf)")).toBe("PdCl₂(dppf)");
    expect(fmt("Ru(bpy)3Cl2")).toBe("Ru(bpy)₃Cl₂");
    expect(fmt("(NH4)2SO4 and Pd(OAc)2")).toBe("(NH₄)₂SO₄ and Pd(OAc)₂");
    expect(fmt("[Fe(CN)6]3-")).toBe("[Fe(CN)₆]³⁻");
    expect(tokenizeScientificRichText("[Ru(bpy)3]2+")).toEqual([
      t("[Ru(bpy)"), b("3"), t("]"), p("2+"),
    ]);
  });

  it("handles hydrates, non-stoichiometry and fractional compositions", () => {
    expect(fmt("CuSO4·5H2O")).toBe("CuSO₄·5H₂O");
    expect(fmt("Ce0.8Zr0.2O2")).toBe("Ce₀.₈Zr₀.₂O₂");
    expect(fmt("TiO2-x and NOx")).toBe("TiO₂₋ₓ and NOₓ");
    expect(fmt("Li1-xCoO2")).toBe("Li₁₋ₓCoO₂");
    expect(fmt("Ti3C2Tx MXene")).toBe("Ti₃C₂Tₓ MXene");
  });

  it("formats substituents in hyphenated organic names", () => {
    expect(fmt("4-NO2-phenyl and 3-CF3 groups, UiO-66-NH2")).toBe(
      "4-NO₂-phenyl and 3-CF₃ groups, UiO-66-NH₂",
    );
    expect(fmt("H2-TPR and NH3-TPD")).toBe("H₂-TPR and NH₃-TPD");
  });
});

describe("chemicalFormulaTypography — solvents & NMR", () => {
  it("superscripts NMR isotope mass numbers", () => {
    expect(tokenizeScientificRichText("1H NMR")).toEqual([p("1"), t("H NMR")]);
    expect(tokenizeScientificRichText("13C{1H} NMR")).toEqual([
      p("13"), t("C{"), p("1"), t("H} NMR"),
    ]);
    expect(fmt("19F NMR, 31P-NMR, 11B NMR, 29Si MAS NMR")).toBe("¹⁹F NMR, ³¹P-NMR, ¹¹B NMR, ²⁹Si MAS NMR");
    expect(fmt("1H, 13C and 31P NMR spectra; 1H-13C HSQC")).toBe(
      "¹H, ¹³C and ³¹P NMR spectra; ¹H-¹³C HSQC",
    );
    expect(fmt("18O-labeling and 13C-enriched CO2")).toBe("¹⁸O-labeling and ¹³C-enriched CO₂");
  });

  it("never touches proton counts, indicated hydrogen or invalid isotopes", () => {
    expectUntouched("δ 7.26 (s, 1H), 3.80 (d, J = 8.0 Hz, 2H), 1.25 (m, 3H)");
    expectUntouched("1H-indole and 2H-chromene and 4H-pyran");
    expectUntouched("5C NMR");
  });

  it("formats deuterated solvents", () => {
    expect(fmt("CDCl3, CD2Cl2, CD3OD, CD3CN, D2O, C6D6")).toBe("CDCl₃, CD₂Cl₂, CD₃OD, CD₃CN, D₂O, C₆D₆");
    expect(tokenizeScientificRichText("DMSO-d6")).toEqual([t("DMSO-d"), b("6")]);
    expect(fmt("THF-d8 and acetone-d6")).toBe("THF-d₈ and acetone-d₆");
    expect(fmt("¹H NMR (400 MHz, DMSO-d6)")).toBe("¹H NMR (400 MHz, DMSO-d₆)");
  });

  it("does not treat immunology markers as deuterated formulas", () => {
    expectUntouched("CD4 and CD8 T cells");
  });
});

describe("chemicalFormulaTypography — ions, charges & units", () => {
  it("superscripts metal cation charges", () => {
    expect(tokenizeScientificRichText("Cu2+")).toEqual([t("Cu"), p("2+")]);
    expect(fmt("Fe3+/Fe2+, Ti3+, Ce3+ and Ce4+ redox")).toBe("Fe³⁺/Fe²⁺, Ti³⁺, Ce³⁺ and Ce⁴⁺ redox");
    expect(fmt("Na+ and K+ and H+")).toBe("Na⁺ and K⁺ and H⁺");
  });

  it("superscripts polyatomic ion charges", () => {
    expect(tokenizeScientificRichText("SO4^2-")).toEqual([t("SO"), b("4"), p("2-")]);
    expect(fmt("PO4^3- and SO42− and NH4+ and NO3-")).toBe("PO₄³⁻ and SO₄²⁻ and NH₄⁺ and NO₃⁻");
    expect(fmt("O2•- radicals")).toBe("O₂•⁻ radicals");
    expect(fmt("[M+H]+ and [M + Na]+")).toBe("[M+H]⁺ and [M + Na]⁺");
  });

  it("does not turn suspended hyphens into charges", () => {
    expect(fmt("Fe2O3- and TiO2-supported catalysts")).toBe("Fe₂O₃- and TiO₂-supported catalysts");
    expect(fmt("O2- and N2-saturated solutions")).toBe("O₂- and N₂-saturated solutions");
    expect(fmt("NO2- and CF3-substituted arenes")).toBe("NO₂- and CF₃-substituted arenes");
  });

  it("superscripts inverse and area/volume units", () => {
    expect(tokenizeScientificRichText("1630 cm-1")).toEqual([t("1630 cm"), p("-1")]);
    expect(fmt("SBET = 125 m2 g-1, Vp = 0.4 cm3 g-1")).toBe("SBET = 125 m² g⁻¹, Vp = 0.4 cm³ g⁻¹");
    expect(fmt("TOF of 120 h-1 and 35 mmol gcat-1 h-1")).toBe("TOF of 120 h⁻¹ and 35 mmol gcat⁻¹ h⁻¹");
    expect(fmt("k = 2.1 M-1 s-1; ΔH = 45 kJ mol-1; Cp in J mol-1 K-1")).toBe(
      "k = 2.1 M⁻¹ s⁻¹; ΔH = 45 kJ mol⁻¹; Cp in J mol⁻¹ K⁻¹",
    );
    expect(fmt("FT-IR (cm−1) and 5 mg L-1")).toBe("FT-IR (cm⁻¹) and 5 mg L⁻¹");
  });

  it("superscripts sp hybridization and explicit exponents", () => {
    expect(tokenizeScientificRichText("sp3")).toEqual([t("sp"), p("3")]);
    expect(fmt("sp2/sp3 ratio and sp2-hybridized carbon")).toBe("sp²/sp³ ratio and sp²-hybridized carbon");
    expect(tokenizeScientificRichText("R^2 = 0.99")).toEqual([t("R"), p("2"), t(" = 0.99")]);
    expect(fmt("1.2 × 10^-3 and 3 × 10−4 M")).toBe("1.2 × 10⁻³ and 3 × 10⁻⁴ M");
  });

  it("does not superscript unit look-alikes without numeric context", () => {
    expectUntouched("the L-1 ligand and M2 macrophages");
    expectUntouched("A-1 and V-1 samples");
  });
});

describe("chemicalFormulaTypography — existing Unicode & markup", () => {
  it("turns existing Unicode subscripts and superscripts into tokens", () => {
    expect(tokenizeScientificRichText("CO₂")).toEqual([t("CO"), b("2")]);
    expect(tokenizeScientificRichText("Fe³⁺")).toEqual([t("Fe"), p("3+")]);
    expect(tokenizeScientificRichText("¹³C NMR in CDCl₃")).toEqual([
      p("13"), t("C NMR in CDCl"), b("3"),
    ]);
    expect(fmt("TiO₂ and cm⁻¹")).toBe("TiO₂ and cm⁻¹");
  });

  it("converts HTML, LaTeX and caret/underscore markup", () => {
    expect(tokenizeScientificRichText("TiO<sub>2</sub>")).toEqual([t("TiO"), b("2")]);
    expect(fmt("Cu<sup>2+</sup> and CO<inf>2</inf>")).toBe("Cu²⁺ and CO₂");
    expect(fmt("TiO$_2$ and $^{13}$C and Fe_{3}O_{4}")).toBe("TiO₂ and ¹³C and Fe₃O₄");
    expect(fmt("H_2O and SO\\textsubscript{4}")).toBe("H₂O and SO₄");
    expect(tokenizeScientificRichText("x^2-1")).toEqual([t("x"), p("2"), t("-1")]);
    expectUntouched("file_2.txt and snake_case_3");
  });
});

describe("chemicalFormulaTypography — protected identifiers (zero false positives)", () => {
  it.each([
    "https://doi.org/10.1021/jacs.5b01234",
    "doi:10.1039/C8CS00123A",
    "10.1002/anie.202312345",
    "arXiv:2401.12345v2",
    "PMC1234567 and PMID: 31234567",
    "CAS 7732-18-5 and 1310-73-2",
    "see Table S2 and Table 3",
    "Fig. 3a, Figure S12b and Scheme 2",
    "[p.12] and pp. 120-125",
    "Entry 2b, Step 3 and compound 2a",
    "published in 2025 (2019–2024)",
    "C18 column, C8 phase",
    "3D printing of 2D materials",
    "B3LYP/6-31G(d) and MP2 calculations",
    "GGA-PBE DFT with R2 = 0.98",
    "GPT4 and Llama3 v1 v2 models",
    "Section S1 and S2 in the SI",
    "PI3K, CB2, HSP70, SN2, BV2, C2C12, H3N2",
    "CO2RR selectivity",
    "NIH3T3 and HEK293 cells, H100 GPU, ISO9001",
    "Pd0 and Fe(III) species",
  ])("keeps %s untouched", (input) => {
    expectUntouched(input);
  });

  it("keeps protected spans intact while formatting surrounding formulas", () => {
    const input = "CO2 reduction (doi:10.1021/acscatal.0c01234, Table S2, 2025) over C3N4";
    expect(fmt(input)).toBe("CO₂ reduction (doi:10.1021/acscatal.0c01234, Table S2, 2025) over C₃N₄");
  });

  it("does not treat English words or Roman numerals as formulas", () => {
    expectUntouched("Hex Box Six Cox Nix In On No He Be");
    expectUntouched("Pb(II) and Cu(I) complexes");
  });
});
