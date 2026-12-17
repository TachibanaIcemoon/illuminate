import { describe, expect, it } from 'vitest';
import {
  ALL_STANDARD_AMINO_ACIDS,
  PROTON_MASS_MONO,
  analyzePeptideByFragmentIons,
  computePeptideNetCharge,
  parsePeptideSequence,
} from './peptideByFragmentIon.js';

describe('peptideByFragmentIon scientific engine', () => {
  it('computes exact elemental formula, monoisotopic/average mass, and precursors for Angiotensin II and 20-AA pan-peptide', () => {
    const angio = analyzePeptideByFragmentIons('DRVYIHPF');
    expect(angio.formulaString).toBe('C50H71N13O12');
    expect(angio.formula).toEqual({ C: 50, H: 71, N: 13, O: 12, S: 0, P: 0 });
    expect(angio.monoisotopicMass).toBeCloseTo(1045.534515, 5);
    expect(angio.averageMass).toBeCloseTo(1046.1786, 3);

    // Bruker MALDI standard Angiotensin II [M+H]+ = 1046.5418, [M+2H]2+ = 523.7745
    const mh1 = angio.precursorIons.find((p) => p.charge === 1)!;
    const mh2 = angio.precursorIons.find((p) => p.charge === 2)!;
    expect(mh1.monoisotopicMz).toBeCloseTo(1046.541791, 5);
    expect(mh2.monoisotopicMz).toBeCloseTo(523.774534, 5);

    // All 20 standard amino acids
    const all20 = analyzePeptideByFragmentIons('ACDEFGHIKLMNPQRSTVWY');
    expect(all20.parsed.length).toBe(20);
    for (const aa of ALL_STANDARD_AMINO_ACIDS) {
      expect(all20.parsed.aminoAcidCounts[aa]).toBe(1);
    }
    // Sum of all 20 Kyte-Doolittle values is -9.8 -> GRAVY = -9.8 / 20 = -0.49
    expect(all20.gravy).toBeCloseTo(-0.49, 10);
    expect(all20.bIons).toHaveLength(19);
    expect(all20.yIons).toHaveLength(19);
    expect(all20.fragmentTable).toHaveLength(76); // 19 * (b+, b2+, y+, y2+)
  });

  it('generates exact Orbitrap reference 1+/2+ b_i and y_j MS/MS ladder for Leu-Enkephalin (YGGFL) and satisfies complementary sum invariant', () => {
    const leuEnk = analyzePeptideByFragmentIons('YGGFL');
    expect(leuEnk.formulaString).toBe('C28H37N5O7');
    expect(leuEnk.monoisotopicMass).toBeCloseTo(555.269299, 5);
    expect(leuEnk.precursorIons[0].monoisotopicMz).toBeCloseTo(556.276575, 5);

    const b1Plus = leuEnk.bIons.map((b) => b.monoisotopicMz1Plus);
    expect(b1Plus[0]).toBeCloseTo(164.070605, 5); // b1+ (Y)
    expect(b1Plus[1]).toBeCloseTo(221.092069, 5); // b2+ (YG)
    expect(b1Plus[2]).toBeCloseTo(278.113533, 5); // b3+ (YGG)
    expect(b1Plus[3]).toBeCloseTo(425.181947, 5); // b4+ (YGGF)

    const y1Plus = leuEnk.yIons.map((y) => y.monoisotopicMz1Plus);
    expect(y1Plus[0]).toBeCloseTo(132.101905, 5); // y1+ (L)
    expect(y1Plus[1]).toBeCloseTo(279.170319, 5); // y2+ (FL)
    expect(y1Plus[2]).toBeCloseTo(336.191783, 5); // y3+ (GFL)
    expect(y1Plus[3]).toBeCloseTo(393.213247, 5); // y4+ (GGFL)

    // Verify 2+ relationship and complementary b_i(1+) + y_{L-i}(1+) = M + 2*H+ invariant
    const expectedPairSum = leuEnk.monoisotopicMass + 2 * PROTON_MASS_MONO;
    for (const row of leuEnk.cleavageLadder) {
      expect(row.b2PlusMz).toBeCloseTo((row.b1PlusMz + PROTON_MASS_MONO) / 2, 10);
      expect(row.y2PlusMz).toBeCloseTo((row.y1PlusMz + PROTON_MASS_MONO) / 2, 10);
      expect(row.b1PlusMz + row.y1PlusMz).toBeCloseTo(expectedPairSum, 10);
    }
  });

  it('localizes N-acetylation (Ac-), C-amidation (-NH2), and Met oxidation mass shifts along b and y fragment ladders', () => {
    // alpha-MSH: Ac-SYSMEHFRWGKPV-NH2 (13-mer, Met at position 4)
    const unmodifiedTermini = analyzePeptideByFragmentIons('SYSMEHFRWGKPV');
    const alphaMsh = analyzePeptideByFragmentIons('Ac-SYSMEHFRWGKPV-NH2');
    const oxAlphaMsh = analyzePeptideByFragmentIons('Ac-SYSM(Ox)EHFRWGKPV-NH2');

    const acDelta = 42.01056468;
    const nh2Delta = -0.98401558;
    const oxDelta = 15.99491462;

    expect(alphaMsh.monoisotopicMass - unmodifiedTermini.monoisotopicMass).toBeCloseTo(
      acDelta + nh2Delta,
      6,
    );

    // Every b_i shifts by Ac- (+42.010565 Da for 1+), every y_j shifts by -NH2 (-0.984016 Da for 1+)
    for (let idx = 0; idx < 12; idx += 1) {
      expect(
        alphaMsh.bIons[idx].monoisotopicMz1Plus - unmodifiedTermini.bIons[idx].monoisotopicMz1Plus,
      ).toBeCloseTo(acDelta, 6);
      expect(
        alphaMsh.yIons[idx].monoisotopicMz1Plus - unmodifiedTermini.yIons[idx].monoisotopicMz1Plus,
      ).toBeCloseTo(nh2Delta, 6);
    }

    // Met(Ox) at position 4 shifts b4..b12 and y10..y12, leaving b1..b3 and y1..y9 untouched
    expect(oxAlphaMsh.monoisotopicMass - alphaMsh.monoisotopicMass).toBeCloseTo(oxDelta, 6);
    for (let i = 1; i <= 12; i += 1) {
      const bDiff1 = oxAlphaMsh.bIons[i - 1].monoisotopicMz1Plus - alphaMsh.bIons[i - 1].monoisotopicMz1Plus;
      const bDiff2 = oxAlphaMsh.bIons[i - 1].monoisotopicMz2Plus - alphaMsh.bIons[i - 1].monoisotopicMz2Plus;
      expect(bDiff1).toBeCloseTo(i >= 4 ? oxDelta : 0, 6);
      expect(bDiff2).toBeCloseTo(i >= 4 ? oxDelta / 2 : 0, 6);
    }
    for (let j = 1; j <= 12; j += 1) {
      const yDiff1 = oxAlphaMsh.yIons[j - 1].monoisotopicMz1Plus - alphaMsh.yIons[j - 1].monoisotopicMz1Plus;
      const yDiff2 = oxAlphaMsh.yIons[j - 1].monoisotopicMz2Plus - alphaMsh.yIons[j - 1].monoisotopicMz2Plus;
      expect(yDiff1).toBeCloseTo(j >= 10 ? oxDelta : 0, 6);
      expect(yDiff2).toBeCloseTo(j >= 10 ? oxDelta / 2 : 0, 6);
    }
  });

  it('parses pS/pT/pY and bracketed phosphorylation syntax identically and models acidic pI shift', () => {
    const kemptide = analyzePeptideByFragmentIons('LRRASLG');
    const phosphoInlinePrefix = analyzePeptideByFragmentIons('LRRApSLG');
    const phosphoBracket = analyzePeptideByFragmentIons('LRRAS[Phospho]LG');
    const phosphoOption = analyzePeptideByFragmentIons('LRRASLG', {
      modifications: [{ position: 5, type: 'Phospho' }],
    });

    const phosphoDelta = 79.96633089;
    expect(phosphoInlinePrefix.monoisotopicMass - kemptide.monoisotopicMass).toBeCloseTo(
      phosphoDelta,
      6,
    );
    expect(phosphoInlinePrefix.formula.P).toBe(1);
    expect(phosphoBracket.monoisotopicMass).toBeCloseTo(phosphoInlinePrefix.monoisotopicMass, 10);
    expect(phosphoOption.monoisotopicMass).toBeCloseTo(phosphoInlinePrefix.monoisotopicMass, 10);

    // Kemptide has 2 Arg + free N-term vs 1 C-term (strongly basic pI ~12.5);
    // phosphorylation introduces two acidic phosphate pKas (1.2, 6.5), dropping pI to ~7.55.
    expect(kemptide.isoelectricPoint).toBeGreaterThan(12.0);
    expect(phosphoInlinePrefix.isoelectricPoint).toBeCloseTo(7.55, 1);
    expect(
      Math.abs(
        computePeptideNetCharge(
          phosphoInlinePrefix.parsed,
          phosphoInlinePrefix.isoelectricPoint,
        ),
      ),
    ).toBeLessThan(1e-11);

    // pY replaces Tyr phenolic -OH ionization with the two phosphate dissociations
    const pTyrAngio = analyzePeptideByFragmentIons('DRVpYIHPF');
    expect(pTyrAngio.isoelectricPoint).toBeLessThan(analyzePeptideByFragmentIons('DRVYIHPF').isoelectricPoint);
    expect(
      Math.abs(computePeptideNetCharge(pTyrAngio.parsed, pTyrAngio.isoelectricPoint)),
    ).toBeLessThan(1e-11);
  });

  it('solves exact bisection isoelectric point (pI) across pKa scales and N/C-terminal capping states', () => {
    for (const scale of ['emboss', 'lehninger', 'bjellqvist'] as const) {
      for (const seq of ['DEDEDE', 'AAAA', 'HHHH', 'KRKRKR', 'ACDEFGHIKLMNPQRSTVWY']) {
        const res = analyzePeptideByFragmentIons(seq, { pKaScale: scale });
        const residualCharge = computePeptideNetCharge(res.parsed, res.isoelectricPoint, scale);
        expect(Math.abs(residualCharge)).toBeLessThan(1e-11);
      }
    }

    // Analytical check: Ac-EAK-NH2 has only Glu (pKa 4.1) and Lys (pKa 10.8) -> exact pI = (4.1 + 10.8)/2 = 7.45
    const cappedZwitterion = analyzePeptideByFragmentIons('Ac-EAK-NH2', { pKaScale: 'emboss' });
    expect(cappedZwitterion.isoelectricPoint).toBeCloseTo(7.45, 8);

    const nCappedOnly = analyzePeptideByFragmentIons('Ac-EAK', { pKaScale: 'emboss' });
    const cCappedOnly = analyzePeptideByFragmentIons('EAK-NH2', { pKaScale: 'emboss' });
    expect(nCappedOnly.isoelectricPoint).toBeLessThan(4.5);
    expect(cCappedOnly.isoelectricPoint).toBeGreaterThan(9.5);

    // Fully capped neutral oligoglycine has zero ionizable groups
    const nonIonizable = analyzePeptideByFragmentIons('Ac-GGGG-NH2');
    expect(nonIonizable.netChargeAtPh7).toBe(0);
    expect(nonIonizable.isoelectricPoint).toBe(7.0);
  });

  it('computes Pace (1995) epsilon_280 and 1 mg/mL A280 in reduced, cystine-oxidized, and Cys-alkylated states', () => {
    // 2 Trp (2*5500 = 11000) + 1 Tyr (1490) + 4 free Cys (2 disulfides * 125 = 250)
    const reduced = analyzePeptideByFragmentIons('CWYCCWC');
    expect(reduced.extinction280.epsilon280Reduced).toBe(12490);
    expect(reduced.extinction280.epsilon280Oxidized).toBe(12740);
    expect(reduced.extinction280.epsilon280).toBe(12490);
    expect(reduced.extinction280.a280PerMgMl).toBeCloseTo(12490 / reduced.averageMass, 8);

    const disulfideAssumed = analyzePeptideByFragmentIons('CWYCCWC', {
      assumeDisulfidesForExtinction: true,
    });
    expect(disulfideAssumed.extinction280.epsilon280).toBe(12740);

    // Alkylating 2 of the 4 Cysteines leaves only 2 free Cys (1 potential disulfide bond = +125)
    const halfAlkylated = analyzePeptideByFragmentIons('C(Cam)WYCC(Cam)WC', {
      assumeDisulfidesForExtinction: true,
    });
    expect(halfAlkylated.extinction280.freeCysCount).toBe(2);
    expect(halfAlkylated.extinction280.potentialDisulfideBonds).toBe(1);
    expect(halfAlkylated.extinction280.epsilon280).toBe(12615);

    const noAromatics = analyzePeptideByFragmentIons('GGGGAAAA');
    expect(noAromatics.extinction280.epsilon280).toBe(0);
    expect(noAromatics.extinction280.a280PerMgMl).toBe(0);
  });

  it('evaluates Kyte-Doolittle GRAVY hydropathy and Ikai aliphatic index accurately', () => {
    const hydrophobic = analyzePeptideByFragmentIons('IVLFMA');
    const hydrophilic = analyzePeptideByFragmentIons('RKDENQ');
    const polyAla = analyzePeptideByFragmentIons('AAAA');

    expect(hydrophobic.gravy).toBeCloseTo((4.5 + 4.2 + 3.8 + 2.8 + 1.9 + 1.8) / 6, 10);
    expect(hydrophilic.gravy).toBeCloseTo((-4.5 - 3.9 - 3.5 - 3.5 - 3.5 - 3.5) / 6, 10);
    expect(polyAla.gravy).toBeCloseTo(1.8, 10);
    expect(polyAla.aliphaticIndex).toBeCloseTo(100.0, 10);
  });

  it('handles single-residue monomer boundary and rejects malformed sequences or out-of-range PTMs', () => {
    // Single free Glycine: C2H5NO2 = 75.032028 Da, 0 internal amide bonds -> empty b/y series
    const gly = analyzePeptideByFragmentIons('G');
    expect(gly.formulaString).toBe('C2H5NO2');
    expect(gly.monoisotopicMass).toBeCloseTo(75.032028, 6);
    expect(gly.bIons).toEqual([]);
    expect(gly.yIons).toEqual([]);
    expect(gly.fragmentTable).toEqual([]);

    // Lowercase unmodified input normalizes cleanly
    expect(parsePeptideSequence('yggfl').canonicalSequence).toBe('YGGFL');

    expect(() => analyzePeptideByFragmentIons('   ')).toThrow(/empty/i);
    expect(() => analyzePeptideByFragmentIons('ACBXG')).toThrow(/Invalid or unsupported amino acid/i);
    expect(() => analyzePeptideByFragmentIons('YGGFM(Ox')).toThrow(/Unclosed modification bracket/i);
    expect(() => analyzePeptideByFragmentIons('YGGFM(Myristoyl)')).toThrow(/Unsupported inline/i);
    expect(() => analyzePeptideByFragmentIons('Ac-YGGFL', { nTerminal: 'H' })).toThrow(/Conflicting/i);
    expect(() =>
      analyzePeptideByFragmentIons('YGGFL', {
        modifications: [{ position: 6, type: 'Oxidation' }],
      }),
    ).toThrow(/out of bounds/i);
  });
});
