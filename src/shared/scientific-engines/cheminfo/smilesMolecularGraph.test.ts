import { describe, expect, it } from 'vitest';
import {
  SmilesParseError,
  computeHillFormula,
  parseSmilesMolecularGraph,
  validateMolecularValence,
} from './smilesMolecularGraph.js';

describe('smilesMolecularGraph — Pure-TS OpenSMILES Parser & Valence Validator', () => {
  it('parses organic subset, multiple bond orders (- = #), and nested/stacked branches (...)', () => {
    const aspirin = parseSmilesMolecularGraph('CC(=O)Oc1ccccc1C(=O)O');
    expect(aspirin.atoms).toHaveLength(13);
    expect(aspirin.bonds).toHaveLength(13);
    expect(aspirin.implicitHydrogens).toBe(8);
    expect(aspirin.ringCount).toBe(1);
    expect(aspirin.hillFormula).toBe('C9H8O4');
    expect(aspirin.isValidValence).toBe(true);
    expect(aspirin.valenceViolations).toHaveLength(0);

    const acrylonitrile = parseSmilesMolecularGraph('C=CC#N');
    expect(acrylonitrile.atoms).toHaveLength(4);
    expect(acrylonitrile.bonds.map((b) => b.order)).toEqual([2, 1, 3]);
    expect(acrylonitrile.implicitHydrogens).toBe(3);
    expect(acrylonitrile.ringCount).toBe(0);
    expect(acrylonitrile.hillFormula).toBe('C3H3N');
    expect(acrylonitrile.isValidValence).toBe(true);

    const neopentane = parseSmilesMolecularGraph('CC(C)(C)C');
    expect(neopentane.atoms[1]?.implicitHydrogens).toBe(0);
    expect(neopentane.atoms[1]?.valence).toBe(4);
    expect(neopentane.implicitHydrogens).toBe(12);
    expect(neopentane.hillFormula).toBe('C5H12');
  });

  it('parses [isotope Symbol chirality Hcount +/-charge :class] bracket atoms and explicit [2H] nodes', () => {
    const labeledAlanine = parseSmilesMolecularGraph('[NH3+:1][C@@H:2]([13CH3:3])C(=O)[O-:4]');
    expect(labeledAlanine.isValidValence).toBe(true);
    expect(labeledAlanine.netCharge).toBe(0);
    expect(labeledAlanine.implicitHydrogens).toBe(0);
    expect(labeledAlanine.bracketHydrogens).toBe(7);
    expect(labeledAlanine.totalHydrogens).toBe(7);
    expect(labeledAlanine.hillFormula).toBe('C3H7NO2');

    expect(labeledAlanine.atoms[0]?.formalCharge).toBe(1);
    expect(labeledAlanine.atoms[0]?.atomClass).toBe(1);
    expect(labeledAlanine.atoms[1]?.chirality).toBe('@@');
    expect(labeledAlanine.atoms[2]?.isotope).toBe(13);
    expect(labeledAlanine.atoms[5]?.formalCharge).toBe(-1);

    // Explicit deuterium node [2H] bonded to carbon must not double-count hydrogens
    const deuteratedMethanol = parseSmilesMolecularGraph('[2H]CO');
    expect(deuteratedMethanol.atoms).toHaveLength(3);
    expect(deuteratedMethanol.atoms[0]?.isotope).toBe(2);
    expect(deuteratedMethanol.atoms[1]?.implicitHydrogens).toBe(2);
    expect(deuteratedMethanol.atoms[1]?.explicitNeighborHydrogens).toBe(1);
    expect(deuteratedMethanol.atoms[1]?.totalHydrogens).toBe(3);
    expect(deuteratedMethanol.totalHydrogens).toBe(4);
    expect(deuteratedMethanol.hillFormula).toBe('CH4O');
    expect(deuteratedMethanol.isValidValence).toBe(true);
  });

  it('handles polycyclic 1..9 closures, %10..%99 closures, explicit ring bonds, and ring-number reuse', () => {
    // Cubane: 8 vertices, 12 edges -> cyclomatic circuit rank = 12 - 8 + 1 = 5
    const cubane = parseSmilesMolecularGraph('C12C3C4C1C5C2C3C45');
    expect(cubane.atoms).toHaveLength(8);
    expect(cubane.bonds).toHaveLength(12);
    expect(cubane.ringCount).toBe(5);
    expect(cubane.ringClosureCount).toBe(5);
    expect(cubane.implicitHydrogens).toBe(8);
    expect(cubane.hillFormula).toBe('C8H8');
    expect(cubane.isValidValence).toBe(true);

    // Multi-digit %12 closure + single-digit 1 closure on the same bridgehead atom
    const propellane = parseSmilesMolecularGraph('C1CCC2%12CCCCC2(C1)CC%12');
    expect(propellane.atoms).toHaveLength(12);
    expect(propellane.bonds).toHaveLength(14);
    expect(propellane.ringCount).toBe(3);
    expect(propellane.hillFormula).toBe('C12H20');
    expect(propellane.isValidValence).toBe(true);

    // Explicit double bond on ring closure `C=1CCCCC1` (cyclohexene) & ring digit `1` reuse
    const cyclohexene = parseSmilesMolecularGraph('C=1CCCCC1');
    const ringBond = cyclohexene.bonds.find((b) => b.isRingClosure);
    expect(ringBond?.type).toBe('double');
    expect(ringBond?.order).toBe(2);
    expect(cyclohexene.hillFormula).toBe('C6H10');

    const reusedRingBiphenyl = parseSmilesMolecularGraph('c1ccccc1-c1ccccc1');
    expect(reusedRingBiphenyl.ringCount).toBe(2);
    expect(reusedRingBiphenyl.hillFormula).toBe('C12H10');
    expect(reusedRingBiphenyl.isValidValence).toBe(true);
  });

  it('parses directional stereochemical single bonds (/ and \\) in chains and ring closures', () => {
    const transButene = parseSmilesMolecularGraph('C/C=C/C');
    expect(transButene.bonds[0]?.type).toBe('up');
    expect(transButene.bonds[0]?.stereo).toBe('/');
    expect(transButene.bonds[0]?.order).toBe(1);
    expect(transButene.bonds[1]?.type).toBe('double');
    expect(transButene.bonds[2]?.type).toBe('up');
    expect(transButene.implicitHydrogens).toBe(8);
    expect(transButene.hillFormula).toBe('C4H8');
    expect(transButene.isValidValence).toBe(true);

    const cisDifluoroethene = parseSmilesMolecularGraph('F/C=C\\F');
    expect(cisDifluoroethene.bonds[0]?.stereo).toBe('/');
    expect(cisDifluoroethene.bonds[2]?.stereo).toBe('\\');
    expect(cisDifluoroethene.hillFormula).toBe('C2H2F2');

    // Consistent directional stereo across ring closure: opening `/1` and closing `\1`
    const cyclicTriene = parseSmilesMolecularGraph('C/1=C/C=C\\C=C\\1');
    expect(cyclicTriene.ringCount).toBe(1);
    expect(cyclicTriene.hillFormula).toBe('C6H6');
    expect(cyclicTriene.isValidValence).toBe(true);
  });

  it('kekulizes fused, heteroaromatic, non-bipartite, and inter-ring aromatic systems accurately', () => {
    // Naphthalene bridgehead carbons have 3 aromatic bonds -> Kekulé valence 1+1+2 = 4 (0 implicit H)
    const naphthalene = parseSmilesMolecularGraph('c1ccc2ccccc2c1');
    expect(naphthalene.ringCount).toBe(2);
    expect(naphthalene.implicitHydrogens).toBe(8);
    expect(naphthalene.hillFormula).toBe('C10H8');
    expect(naphthalene.isValidValence).toBe(true);
    expect(naphthalene.atoms[3]?.valence).toBe(4);
    expect(naphthalene.atoms[3]?.implicitHydrogens).toBe(0);

    // Caffeine: fused xanthine core with exocyclic c(=O) and n(C)
    const caffeine = parseSmilesMolecularGraph('Cn1cnc2c1c(=O)n(C)c(=O)n2C');
    expect(caffeine.atoms).toHaveLength(14);
    expect(caffeine.bonds).toHaveLength(15);
    expect(caffeine.ringCount).toBe(2);
    expect(caffeine.implicitHydrogens).toBe(10);
    expect(caffeine.hillFormula).toBe('C8H10N4O2');
    expect(caffeine.isValidValence).toBe(true);

    // Azulene: non-bipartite fused 5+7 aromatic ring system
    const azulene = parseSmilesMolecularGraph('c1ccc2cccc2cc1');
    expect(azulene.ringCount).toBe(2);
    expect(azulene.hillFormula).toBe('C10H8');
    expect(azulene.isValidValence).toBe(true);

    // Pyrrole (`[nH]`) and biphenyl without explicit `-` (`c1ccccc1c2ccccc2`)
    const pyrrole = parseSmilesMolecularGraph('c1cc[nH]c1');
    expect(pyrrole.implicitHydrogens).toBe(4);
    expect(pyrrole.bracketHydrogens).toBe(1);
    expect(pyrrole.hillFormula).toBe('C4H5N');
    expect(pyrrole.isValidValence).toBe(true);

    const biphenylImplicit = parseSmilesMolecularGraph('c1ccccc1c2ccccc2');
    const bridgeBond = biphenylImplicit.bonds.find((b) => b.source === 5 && b.target === 6);
    expect(bridgeBond?.type).toBe('single');
    expect(bridgeBond?.order).toBe(1);
    expect(biphenylImplicit.hillFormula).toBe('C12H10');
    expect(biphenylImplicit.isValidValence).toBe(true);
  });

  it('computes exact IUPAC Hill formulas for carbon, non-carbon, multi-component salts, and ions', () => {
    expect(parseSmilesMolecularGraph('FC(Cl)Br').hillFormula).toBe('CHBrClF');
    expect(parseSmilesMolecularGraph('OS(=O)(=O)O').hillFormula).toBe('H2O4S');
    expect(parseSmilesMolecularGraph('N').hillFormula).toBe('H3N');

    const salt = parseSmilesMolecularGraph('[Na+].[Cl-]');
    expect(salt.connectedComponents).toBe(2);
    expect(salt.ringCount).toBe(0);
    expect(salt.netCharge).toBe(0);
    expect(salt.hillFormula).toBe('ClNa');
    expect(salt.isValidValence).toBe(true);

    const ammonium = parseSmilesMolecularGraph('[NH4+]');
    expect(ammonium.hillFormula).toBe('H4N+');
    expect(ammonium.elementalHillFormula).toBe('H4N');
    expect(ammonium.isValidValence).toBe(true);

    const sulfate = parseSmilesMolecularGraph('[O-]S(=O)(=O)[O-]');
    expect(sulfate.hillFormula).toBe('O4S-2');
    expect(sulfate.elementalHillFormula).toBe('O4S');
    expect(sulfate.isValidValence).toBe(true);

    // Isoelectronic triple-bonded carbon monoxide [C-]#[O+]
    const carbonMonoxide = parseSmilesMolecularGraph('[C-]#[O+]');
    expect(carbonMonoxide.hillFormula).toBe('CO');
    expect(carbonMonoxide.isValidValence).toBe(true);
    expect(computeHillFormula({})).toBe('');
  });

  it('flags over-valence and charge-mismatch valence violations accurately', () => {
    // Pentavalent Texas carbon
    const texasCarbon = parseSmilesMolecularGraph('CC(C)(C)(C)C');
    expect(texasCarbon.isValidValence).toBe(false);
    expect(texasCarbon.valenceViolations[0]?.atomIndex).toBe(1);
    expect(texasCarbon.valenceViolations[0]?.kind).toBe('over_valence');
    expect(texasCarbon.valenceViolations[0]?.actualValence).toBe(5);
    expect(validateMolecularValence(texasCarbon).isValid).toBe(false);

    // Bracket [CH5]
    const ch5 = parseSmilesMolecularGraph('[CH5]');
    expect(ch5.isValidValence).toBe(false);
    expect(ch5.valenceViolations[0]?.kind).toBe('over_valence');

    // Neutral tetravalent nitrogen (missing +1 charge)
    const neutralQuatN = parseSmilesMolecularGraph('CN(C)(C)C');
    expect(neutralQuatN.isValidValence).toBe(false);
    expect(neutralQuatN.valenceViolations[0]?.symbol).toBe('N');
    expect(neutralQuatN.valenceViolations[0]?.kind).toBe('invalid_valence');
    expect(neutralQuatN.valenceViolations[0]?.actualValence).toBe(4);

    // Hypervalent neutral oxygen, fluorine, unbracketed chlorine, and divalent alkoxide O-
    expect(parseSmilesMolecularGraph('C=O=C').isValidValence).toBe(false);
    expect(parseSmilesMolecularGraph('CFC').isValidValence).toBe(false);
    expect(parseSmilesMolecularGraph('CClC').isValidValence).toBe(false);
    expect(parseSmilesMolecularGraph('C[O-]C').isValidValence).toBe(false);
  });

  it('flags non-Kekulizable aromatic violations and supports optional allowRadicals mode', () => {
    // Neutral 5-carbon aromatic ring c1cccc1 (5 pi electrons) cannot Kekulize as closed-shell
    const neutralCp = parseSmilesMolecularGraph('c1cccc1');
    expect(neutralCp.isValidValence).toBe(false);
    expect(neutralCp.valenceViolations.some((v) => v.kind === 'kekulization_failed')).toBe(true);

    // Cyclopentadienyl anion [cH-]1cccc1 (6 pi electrons, Hückel 4n+2) Kekulizes cleanly
    const cpAnion = parseSmilesMolecularGraph('[cH-]1cccc1');
    expect(cpAnion.isValidValence).toBe(true);
    expect(cpAnion.hillFormula).toBe('C5H5-');

    // sp3 gem-dimethyl carbon marked aromatic `c`
    const sp3Aromatic = parseSmilesMolecularGraph('Cc1(C)ccccc1');
    expect(sp3Aromatic.isValidValence).toBe(false);
    expect(sp3Aromatic.valenceViolations[0]?.kind).toBe('kekulization_failed');

    // Explicit aromatic bond `:` between aliphatic carbons
    const badAromBond = parseSmilesMolecularGraph('C:C');
    expect(badAromBond.isValidValence).toBe(false);
    expect(badAromBond.valenceViolations[0]?.kind).toBe('invalid_aromatic_bond');

    // Sub-valent methyl radical [CH3]
    const radicalDefault = parseSmilesMolecularGraph('[CH3]');
    expect(radicalDefault.isValidValence).toBe(false);
    expect(radicalDefault.valenceViolations[0]?.kind).toBe('under_valence');

    const radicalAllowed = parseSmilesMolecularGraph('[CH3]', { allowRadicals: true });
    expect(radicalAllowed.isValidValence).toBe(true);
  });

  it('throws SmilesParseError on malformed SMILES syntax', () => {
    expect(() => parseSmilesMolecularGraph('   ')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('[13CH3')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('CC(C')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('CC)C')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('CC()C')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('C1CCCCC')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('C%9CCCC')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('C=1CCCCC#1')).toThrow(SmilesParseError);
    expect(() => parseSmilesMolecularGraph('C/1=C/C=C\\C=C/1')).toThrow(SmilesParseError);
  });
});
