import { describe, expect, it } from 'vitest';
import {
  ELECTRON_MASS_DA,
  analyzeFormulaDbeMassPct,
  computeDbeFromCounts,
  deriveEmpiricalFormulaFromMassPct,
  getElementReference,
  parseChemicalFormula,
  verifyCombustionAnalysis,
} from './unsaturationDbeMassPct.js';

describe('unsaturationDbeMassPct engine', () => {
  it('computes exact DBE, monoisotopic/molar/nominal masses, Nitrogen Rule & mass-% for caffeine and benzene', () => {
    const benzene = analyzeFormulaDbeMassPct('C6H6');
    expect(benzene.hillFormula).toBe('C6H6');
    expect(benzene.dbe).toBe(4);
    expect(benzene.unsaturation.canContainBenzeneRing).toBe(true);
    expect(benzene.monoisotopicMass).toBeCloseTo(78.046950193, 8);
    expect(benzene.molarMass).toBeCloseTo(78.114, 5);
    expect(benzene.nominalMass).toBe(78);
    expect(benzene.nitrogenRule.obeysClassicNitrogenRule).toBe(true);
    expect(benzene.nitrogenRule.nitrogenParity).toBe('even');
    expect(benzene.nitrogenRule.nominalMassParity).toBe('even');

    const caffeine = analyzeFormulaDbeMassPct('C8H10N4O2');
    expect(caffeine.hillFormula).toBe('C8H10N4O2');
    // 8 - 10/2 + 4/2 + 1 = 6 (purine bicyclic core + 4 double bonds)
    expect(caffeine.dbe).toBe(6);
    expect(caffeine.unsaturation.strictOrganicDbe).toBe(6);
    expect(caffeine.monoisotopicMass).toBeCloseTo(194.080375579, 8);
    expect(caffeine.molarMass).toBeCloseTo(194.194, 5);
    expect(caffeine.nominalMass).toBe(194);
    expect(caffeine.massDefectDa).toBeCloseTo(0.080375579, 8);
    expect(caffeine.nitrogenRule.nitrogenCount).toBe(4);
    expect(caffeine.nitrogenRule.nitrogenParity).toBe('even');
    expect(caffeine.nitrogenRule.nominalMassParity).toBe('even');
    expect(caffeine.nitrogenRule.expectedProtonatedAdductNominalMz).toBe(195);
    expect(caffeine.nitrogenRule.expectedProtonatedAdductParity).toBe('odd');
    expect(caffeine.nitrogenRule.obeysClassicNitrogenRule).toBe(true);

    expect(caffeine.massPercentByElement.C).toBeCloseTo(49.480416, 4);
    expect(caffeine.massPercentByElement.H).toBeCloseTo(5.190686, 4);
    expect(caffeine.massPercentByElement.N).toBeCloseTo(28.851561, 4);
    expect(caffeine.massPercentByElement.O).toBeCloseTo(16.477337, 4);

    const totalPct = Object.values(caffeine.massPercentByElement).reduce((s, v) => s + v, 0);
    expect(totalPct).toBeCloseTo(100, 4);
    expect(caffeine.acsAnalCalcdText).toBe(
      'Anal. Calcd for C8H10N4O2: C, 49.48; H, 5.19; N, 28.85; O, 16.48.',
    );
  });

  it('validates odd-nitrogen Nitrogen-Rule parity for cocaine (C17H21NO4) and pyridine (C5H5N)', () => {
    const cocaine = analyzeFormulaDbeMassPct('C17H21NO4');
    // 17 - 21/2 + 1/2 + 1 = 8
    expect(cocaine.dbe).toBe(8);
    expect(cocaine.nominalMass).toBe(303);
    expect(cocaine.nitrogenRule.nitrogenCount).toBe(1);
    expect(cocaine.nitrogenRule.nitrogenParity).toBe('odd');
    expect(cocaine.nitrogenRule.nominalMassParity).toBe('odd');
    expect(cocaine.nitrogenRule.expectedProtonatedAdductNominalMz).toBe(304);
    expect(cocaine.nitrogenRule.expectedProtonatedAdductParity).toBe('even');
    expect(cocaine.nitrogenRule.obeysClassicNitrogenRule).toBe(true);

    const pyridine = analyzeFormulaDbeMassPct('C5H5N');
    expect(pyridine.dbe).toBe(4);
    expect(pyridine.nominalMass).toBe(79);
    expect(pyridine.nitrogenRule.obeysClassicNitrogenRule).toBe(true);
  });

  it('treats halogens (F, Cl, Br, I) as monovalent X in DBE and uses 79Br / 35Cl nominal isotopes', () => {
    expect(getElementReference('Br')?.nominalMass).toBe(79);
    expect(getElementReference('Cl')?.nominalMass).toBe(35);

    // Halothane: CF3CHBrCl -> saturated haloalkane, DBE = 2 - (1 + 5)/2 + 0 + 1 = 0
    const halothane = analyzeFormulaDbeMassPct('CF3CHBrCl');
    expect(halothane.hillFormula).toBe('C2HBrClF3');
    expect(halothane.dbe).toBe(0);
    expect(halothane.unsaturation.halogenCount).toBe(5);
    // Nominal mass = 2*12 + 1 + 79 + 35 + 3*19 = 196 (even, matching 0 N!)
    expect(halothane.nominalMass).toBe(196);
    expect(halothane.nitrogenRule.obeysClassicNitrogenRule).toBe(true);
    expect(halothane.monoisotopicMass).toBeCloseTo(195.8902248, 6);
    expect(halothane.molarMass).toBeCloseTo(197.379209, 5);
  });

  it('parses nested brackets, coordination complexes, hydrates (· / . / Unicode) & non-carbon Hill order', () => {
    const diisopropylamine = analyzeFormulaDbeMassPct('((CH3)2CH)2NH');
    expect(diisopropylamine.hillFormula).toBe('C6H15N');
    expect(diisopropylamine.dbe).toBe(0);

    const hexammineCobalt = analyzeFormulaDbeMassPct('[Co(NH3)6]Cl3');
    expect(hexammineCobalt.hillFormula).toBe('Cl3CoH18N6');
    expect(hexammineCobalt.elementCounts).toEqual({ Cl: 3, Co: 1, H: 18, N: 6 });

    const pentahydrateMidDot = analyzeFormulaDbeMassPct('CuSO4·5H2O');
    const pentahydrateAsciiDot = analyzeFormulaDbeMassPct('CuSO4.5H2O');
    const pentahydrateUnicode = analyzeFormulaDbeMassPct('CuSO₄·5H₂O');

    expect(pentahydrateMidDot.hillFormula).toBe('CuH10O9S');
    expect(pentahydrateMidDot.componentCount).toBe(2);
    expect(pentahydrateMidDot.molarMass).toBeCloseTo(249.677, 3);
    expect(pentahydrateAsciiDot.elementCounts).toEqual(pentahydrateMidDot.elementCounts);
    expect(pentahydrateUnicode.elementCounts).toEqual(pentahydrateMidDot.elementCounts);

    // Non-carbon Hill System strictly alphabetical ordering
    expect(parseChemicalFormula('H2SO4').hillFormula).toBe('H2O4S');
    expect(parseChemicalFormula('NH3').hillFormula).toBe('H3N');
  });

  it('handles deuterated & [13C]-labeled isotopologues and diagnoses Nitrogen-Rule parity shifts & radicals', () => {
    const cdcl3 = analyzeFormulaDbeMassPct('CDCl3');
    expect(cdcl3.dbe).toBe(0);
    expect(cdcl3.unsaturation.hydrogenEquivalentCount).toBe(1);
    expect(cdcl3.monoisotopicMass).toBeCloseTo(118.920660, 6);
    expect(cdcl3.nominalMass).toBe(119); // 12 + 2 + 105 = 119 (odd due to single D)
    expect(cdcl3.nitrogenRule.obeysClassicNitrogenRule).toBe(false);
    expect(cdcl3.nitrogenRule.parityShiftContributors.some((c) => c.startsWith('D x1'))).toBe(true);

    // Even number of D atoms (C6D6) cancels out parity flips: nominal 84 (even), N = 0 (even)
    const benzeneD6 = analyzeFormulaDbeMassPct('C6D6');
    expect(benzeneD6.dbe).toBe(4);
    expect(benzeneD6.nominalMass).toBe(84);
    expect(benzeneD6.nitrogenRule.obeysClassicNitrogenRule).toBe(true);
    expect(benzeneD6.nitrogenRule.parityShiftContributors).toHaveLength(0);

    // Mono-13C benzene: [13C]C5H6
    const labeledBenzene = analyzeFormulaDbeMassPct('[13C]C5H6');
    expect(labeledBenzene.hillFormula).toBe('C6H6');
    expect(labeledBenzene.dbe).toBe(4);
    expect(labeledBenzene.nominalMass).toBe(79);
    expect(labeledBenzene.monoisotopicMass).toBeCloseTo(79.050305028, 8);
    expect(labeledBenzene.nitrogenRule.obeysClassicNitrogenRule).toBe(false);
    expect(labeledBenzene.nitrogenRule.parityShiftContributors.some((c) => c.includes('[13C]'))).toBe(true);

    // Nitric oxide free radical (NO•): half-integer DBE = 1.5, N = 1 (odd), nominal = 30 (even)
    const nitricOxide = analyzeFormulaDbeMassPct('NO');
    expect(nitricOxide.dbe).toBe(1.5);
    expect(nitricOxide.unsaturation.isIntegerDbe).toBe(false);
    expect(nitricOxide.unsaturation.electronParityClassification).toBe('neutral-radical');
    expect(nitricOxide.nitrogenRule.obeysClassicNitrogenRule).toBe(false);
  });

  it('computes electron-mass-adjusted exact mass, m/z, and ion electron-parity for charged species', () => {
    const protonatedCaffeine = analyzeFormulaDbeMassPct('[C8H11N4O2]+');
    expect(protonatedCaffeine.charge).toBe(1);
    expect(protonatedCaffeine.hillFormula).toBe('C8H11N4O2+');
    // Even-electron [M+H]+ ion has half-integer raw RDBE = 5.5, neutral parent DBE = 6
    expect(protonatedCaffeine.dbe).toBe(5.5);
    expect(protonatedCaffeine.unsaturation.chargeAdjustedNeutralDbe).toBe(6);
    expect(protonatedCaffeine.unsaturation.electronParityClassification).toBe('even-electron-ion');
    expect(protonatedCaffeine.ionExactMass).toBeCloseTo(
      protonatedCaffeine.monoisotopicMass - ELECTRON_MASS_DA,
      9,
    );
    expect(protonatedCaffeine.mz).toBeCloseTo(195.087652031, 8);

    const sulfate = analyzeFormulaDbeMassPct('SO₄²⁻');
    expect(sulfate.charge).toBe(-2);
    expect(sulfate.hillFormula).toBe('[O4S]2-');
    expect(sulfate.ionExactMass).toBeCloseTo(
      sulfate.monoisotopicMass + 2 * ELECTRON_MASS_DA,
      9,
    );
    expect(sulfate.mz).toBeCloseTo(sulfate.ionExactMass / 2, 9);
  });

  it('expands unambiguous organic abbreviations (Ph3P, TMS) with generalized covalent valence DBE', () => {
    const pph3 = analyzeFormulaDbeMassPct('Ph3P');
    expect(pph3.hillFormula).toBe('C18H15P');
    // 3 phenyl rings -> DBE = 18 - 15/2 + 1/2 + 1 = 12
    expect(pph3.dbe).toBe(12);

    const tms = analyzeFormulaDbeMassPct('SiMe4');
    expect(tms.hillFormula).toBe('C4H12Si');
    // Saturated tetramethylsilane -> generalized covalent DBE = (4 + 1) - 12/2 + 1 = 0
    expect(tms.dbe).toBe(0);
    expect(tms.unsaturation.strictOrganicDbe).toBe(-1);
    expect(computeDbeFromCounts({ C: 4, H: 12, Si: 1 }).dbe).toBe(0);
  });

  it('verifies ACS ±0.40% combustion microanalysis purity and back-calculates empirical/molecular formulas', () => {
    const passingAudit = verifyCombustionAnalysis('C8H10N4O2', {
      C: 49.35,
      H: 5.24,
      N: 28.71,
    });
    expect(passingAudit.passesPurityCriterion).toBe(true);
    expect(passingAudit.maxAbsErrorPct).toBeLessThanOrEqual(0.4);
    expect(passingAudit.acsReportText).toBe(
      'Anal. Calcd for C8H10N4O2: C, 49.48; H, 5.19; N, 28.85. Found: C, 49.35; H, 5.24; N, 28.71.',
    );

    const failingAudit = verifyCombustionAnalysis('C8H10N4O2', {
      C: 48.8,
      H: 5.2,
      N: 28.85,
    });
    expect(failingAudit.passesPurityCriterion).toBe(false);
    expect(failingAudit.maxAbsErrorPct).toBeGreaterThan(0.4);

    // Glucose combustion %C = 40.00%, %H = 6.71%, remaining O balance inferred (~53.29%), MW ~ 180.16
    const solved = deriveEmpiricalFormulaFromMassPct(
      { C: 40.0, H: 6.71 },
      { inferOxygenBalance: true, targetMolarMass: 180.16 },
    );
    expect(solved.empiricalHillFormula).toBe('CH2O');
    expect(solved.molecularScaleFactor).toBe(6);
    expect(solved.molecularHillFormula).toBe('C6H12O6');
    expect(solved.molecularAnalysis.dbe).toBe(1);
    expect(solved.maxResidualMassPctError).toBeLessThan(0.05);
  });

  it('rejects empty, unknown-element, or bracket-unbalanced formulas deterministically', () => {
    expect(() => analyzeFormulaDbeMassPct('   ')).toThrow(/empty/i);
    expect(() => analyzeFormulaDbeMassPct('Qz2O')).toThrow(/Unknown chemical element/i);
    expect(() => analyzeFormulaDbeMassPct('Ca(OH2')).toThrow(/Unclosed bracket/i);
    expect(() => analyzeFormulaDbeMassPct('C6H6]')).toThrow(/Unmatched closing bracket/i);
    expect(() => analyzeFormulaDbeMassPct('C6()H6')).toThrow(/Empty bracket group/i);
  });
});
