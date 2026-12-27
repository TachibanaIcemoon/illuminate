import { describe, expect, it } from "vitest";
import {
  latexToUnicodeAcademic,
  mhchemToUnicode,
  unicodeFormulaToMhchem,
  unicodeToBibtexLatex,
} from "./latexBibtexUnicode.js";

describe("latexBibtexUnicode — Bidirectional LaTeX/mhchem <-> Unicode Academic Converter", () => {
  it("converts all BibTeX and LaTeX diacritic variants to canonical NFC Unicode", () => {
    const input =
      "Schr{\\\"o}dinger, M{\\\"{u}}ller, \\\"Oster, {\\aa}ngstr{\\\"o}m, {\\AA}ngstr\\\"om, " +
      "\\'{e}tude, {\\'e}tude, {\\'{E}}tard, M{\\o}ller, Erd{\\H{o}}s, \\v{S}t\\v{e}p\\'{a}nek, " +
      "Fran{\\c{c}}ois, Stanis{\\l}aw, Gau{\\ss}, na{\\\"{\\i}}ve, Rodr{\\'\\i}guez, Kad{\\i}k{\\\"o}y";

    expect(latexToUnicodeAcademic(input)).toBe(
      "Schrödinger, Müller, Öster, ångström, Ångström, " +
        "étude, étude, Étard, Møller, Erdős, Štěpánek, " +
        "François, Stanisław, Gauß, naïve, Rodríguez, Kadıköy",
    );
  });

  it("converts Unicode diacritics (both NFC and decomposed NFD) to BibTeX-safe LaTeX", () => {
    const unicode = "Schrödinger, Ångström, ångström, Étard, François, Erdős, Štěpánek, Møller, Gauß, naïve";
    const bibtex = unicodeToBibtexLatex(unicode);

    expect(bibtex).toBe(
      "Schr{\\\"o}dinger, {\\AA}ngstr{\\\"o}m, {\\aa}ngstr{\\\"o}m, {\\'E}tard, " +
        "Fran{\\c{c}}ois, Erd{\\H{o}}s, {\\v{S}}t{\\v{e}}p{\\'a}nek, M{\\o}ller, Gau{\\ss}, na{\\\"\\i}ve",
    );

    // Decomposed NFD input normalizes to identical BibTeX macros (`a + \u030A` -> `{\aa}`, `o + \u0308` -> `{\"o}`)
    const nfd = "Schro\u0308dinger and a\u030Angstro\u0308m and e\u0301tude";
    expect(unicodeToBibtexLatex(nfd)).toBe("Schr{\\\"o}dinger and {\\aa}ngstr{\\\"o}m and {\\'e}tude");

    // Plain LaTeX macro style option
    expect(unicodeToBibtexLatex("ö å é ç", { diacriticStyle: "latex-macro" })).toBe(
      "\\\"{o} \\aa{} \\'{e} \\c{c}",
    );
  });

  it("converts Greek letters, inline math, scientific operators, and TeX typography to Unicode", () => {
    const latex =
      "First-Principles {DFT+$U$} Study of $\\alpha$- and $\\gamma$-Phases by M{\\o}ller--Plesset Theory---" +
      "Activation ($\\Delta G^{\\ddagger} = 14.5 \\times 10^{-3}$~\\text{eV}, $\\frac{1}{2} O_2$, $\\sqrt{2}$) " +
      "at $298 \\pm 2$~K and $\\le 50~^\\circ\\text{C}$ in ``Operando'' Spectroscopy (1650~$\\text{cm}^{-1}$)";

    expect(latexToUnicodeAcademic(latex)).toBe(
      "First-Principles DFT+U Study of α- and γ-Phases by Møller–Plesset Theory—" +
        "Activation (ΔG‡ = 14.5 × 10⁻³ eV, 1/2 O₂, √2) " +
        "at 298 ± 2 K and ≤ 50 °C in “Operando” Spectroscopy (1650 cm⁻¹)",
    );

    // Standalone math macros without `$...$` delimiters
    expect(latexToUnicodeAcademic("Yield: 92 \\pm 3\\% for \\alpha-isomer")).toBe(
      "Yield: 92 ± 3% for α-isomer",
    );
  });

  it("converts mhchem \\ce{...} chemical formulas, complexes, isotopes, hydrates, and reactions to Unicode", () => {
    expect(
      latexToUnicodeAcademic(
        "Catalysts \\ce{Fe2O3}, \\ce{[Cu(NH3)4]^2+}, \\ce{[Fe(CN)6]^{3-}}, \\ce{SO4^2-}, " +
          "\\ce{^{13}CO2}, \\ce{CuSO4.5H2O}, \\ce{0.5 O2}, \\ce{Li_{1-x}CoO2}, \\ce{CH3-CH2-OH}, \\ce{HC#CH}",
      ),
    ).toBe(
      "Catalysts Fe₂O₃, [Cu(NH₃)₄]²⁺, [Fe(CN)₆]³⁻, SO₄²⁻, " +
        "¹³CO₂, CuSO₄·5H₂O, 0.5 O₂, Li₁₋ₓCoO₂, CH₃-CH₂-OH, HC≡CH",
    );

    expect(
      latexToUnicodeAcademic(
        "Reactions: \\ce{2 H2 + O2 -> 2 H2O}, \\ce{N2 + 3 H2 <=> 2 NH3}, and \\ce{Na+ + Cl- -> NaCl (v)}",
      ),
    ).toBe(
      "Reactions: 2 H₂ + O₂ → 2 H₂O, N₂ + 3 H₂ ⇌ 2 NH₃, and Na⁺ + Cl⁻ → NaCl ↓",
    );

    expect(mhchemToUnicode("OH^.")).toBe("OH•");
  });

  it("converts Unicode chemical formulas, ions, isotopes, hydrates, and reaction equations to \\ce{...}", () => {
    expect(
      unicodeToBibtexLatex(
        "α-Fe₂O₃ and [Cu(NH₃)₄]²⁺ with SO₄²⁻, ¹³CO₂, CuSO₄·5H₂O, Li₁₋ₓCoO₂, Fe₀.₅Co₀.₅O, (Fe₂O₃, Al₂O₃), and Fe₂O₃-Supported Pt/CeO₂.",
      ),
    ).toBe(
      "$\\alpha$-\\ce{Fe2O3} and \\ce{[Cu(NH3)4]^2+} with \\ce{SO4^2-}, \\ce{^{13}CO2}, " +
        "\\ce{CuSO4.5H2O}, \\ce{Li_{1-x}CoO2}, \\ce{Fe_{0.5}Co_{0.5}O}, (\\ce{Fe2O3}, \\ce{Al2O3}), and \\ce{Fe2O3}-Supported Pt/\\ce{CeO2}.",
    );

    expect(
      unicodeToBibtexLatex("Equilibrium (N₂ + 3 H₂ ⇌ 2 NH₃) and Na⁺ + Cl⁻ → NaCl"),
    ).toBe("Equilibrium (\\ce{N2 + 3 H2 <=> 2 NH3}) and \\ce{Na^+ + Cl^- -> NaCl}");

    expect(unicodeFormulaToMhchem("[Fe(CN)₆]³⁻")).toBe("[Fe(CN)6]^3-");
  });

  it("disambiguates spectroscopy/math variables, units, and English words from chemical formulas", () => {
    const text =
      "He was in Co with As and No catalyst: R² = 0.99, S² variance, T₁ and S₁ states, " +
      "sp² carbon at 1650 cm⁻¹ (10⁻³ mol) vs S²⁻, S₈, O₃, and H⁺";

    const converted = unicodeToBibtexLatex(text);

    // Plain English words & math/unit tokens must NOT become \ce{...}
    expect(converted).toContain("He was in Co with As and No catalyst:");
    expect(converted).toContain("R$^2$ = 0.99");
    expect(converted).toContain("S$^2$ variance");
    expect(converted).toContain("T$_1$ and S$_1$ states");
    expect(converted).toContain("sp$^2$ carbon at 1650 cm$^{-1}$ (10$^{-3}$ mol)");

    // Genuine chemical ions & allotropes MUST become \ce{...}
    expect(converted).toContain("vs \\ce{S^2-}, \\ce{S8}, \\ce{O3}, and \\ce{H^+}");
  });

  it("handles escaped LaTeX reserved characters cleanly in both directions", () => {
    const latex = "Yield 95\\% in \\$50 batch \\#1 for A \\& B\\_2 in \\{set\\} at {\\~{}}300~K";
    const unicode = latexToUnicodeAcademic(latex);
    expect(unicode).toBe("Yield 95% in $50 batch #1 for A & B_2 in {set} at ~300 K");

    const backToBibtex = unicodeToBibtexLatex(unicode);
    expect(backToBibtex).toBe(
      "Yield 95\\% in \\$50 batch \\#1 for A \\& B\\_2 in \\{set\\} at \\textasciitilde{}300 K",
    );
    expect(latexToUnicodeAcademic(backToBibtex)).toBe(unicode);
  });

  it("supports converter options for protective braces, non-breaking spaces, and acronym protection", () => {
    expect(
      latexToUnicodeAcademic("{DFT} Study by Schr{\\\"o}dinger at 298~K", {
        stripProtectiveBraces: false,
        tildeAs: "nbsp",
      }),
    ).toBe("{DFT} Study by Schrödinger at 298\u00A0K");

    expect(
      unicodeToBibtexLatex("Operando NMR and DFT Study of pH-Dependent CO₂ Reduction", {
        protectAcronyms: true,
      }),
    ).toBe("Operando {NMR} and {DFT} Study of {pH}-Dependent \\ce{CO2} Reduction");
  });

  it("guarantees lossless Unicode -> BibTeX/LaTeX -> Unicode round-trip on complex academic titles", () => {
    const complexAcademicSamples = [
      "Ab Initio Study of α-Fe₂O₃ and γ-Al₂O₃ Catalysts for CO₂ Hydrogenation at 298 ± 2 K",
      "Schrödinger–Møller–Plesset Analysis of [Cu(NH₃)₄]²⁺ and SO₄²⁻ in ¹³CO₂-Saturated H₂O",
      "Étard & Bäcklund Rearrangements (ΔG‡ = 14.5 × 10⁻³ eV, ≤ 50 °C, 98% selectivity)",
      "Reversible Ammonia Synthesis: N₂ + 3 H₂ ⇌ 2 NH₃ over Ru/CeO₂ (Erdős & Štěpánek, pp. 120–135)",
      "Delithiation Kinetics of Li₁₋ₓCoO₂ and CuSO₄·5H₂O Dehydration Monitored at 1620 cm⁻¹",
    ];

    for (const sample of complexAcademicSamples) {
      const bibtex = unicodeToBibtexLatex(sample);
      const roundTripped = latexToUnicodeAcademic(bibtex);
      expect(roundTripped).toBe(sample);
    }
  });
});
