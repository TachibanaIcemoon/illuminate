import { describe, expect, it } from "vitest";
import {
  butinaCluster,
  compareFingerprints,
  computeMorganFingerprint,
  computeSimilarityMatrix,
  diceSimilarity,
  fnv1aMurmur32,
  parseSmilesGraph,
  popcount32,
  tanimotoSimilarity,
} from "./morganTanimotoSimilarity.js";

describe("morganTanimotoSimilarity — Pure-TS ECFP4 Fingerprint, Similarity Matrix & Butina Clustering", () => {
  it("parses complex SMILES graphs with ring bridges, two-digit rings, salts, and implicit hydrogens", () => {
    // Caffeine: C8 H10 N4 O2 -> 14 heavy atoms, 15 bonds, 2 fused aromatic rings
    const caffeine = parseSmilesGraph("Cn1cnc2c1c(=O)n(C)c(=O)n2C");
    expect(caffeine.atoms).toHaveLength(14);
    expect(caffeine.bonds).toHaveLength(15);
    expect(caffeine.ringCount).toBe(2);
    const totalH = caffeine.atoms.reduce((sum, a) => sum + a.totalHydrogens, 0);
    expect(totalH).toBe(10);

    // Biphenyl written without explicit '-' between aromatic rings: central C-C bond must be single & non-ring
    const biphenyl = parseSmilesGraph("c1ccccc1c2ccccc2");
    expect(biphenyl.atoms).toHaveLength(12);
    expect(biphenyl.ringCount).toBe(2);
    const bridgeBonds = biphenyl.bonds.filter((b) => !b.inRing);
    expect(bridgeBonds).toHaveLength(1);
    expect(bridgeBonds[0].order).toBe(1);
    expect(bridgeBonds[0].isAromatic).toBe(false);

    // Two-digit ring closure (%10) + disconnected salt fragment + chiral center
    const sodiumLactate = parseSmilesGraph("C%10[C@@H](O)C(=O)[O-].C%10.[Na+]");
    const naAtom = sodiumLactate.atoms.find((a) => a.symbol === "Na");
    expect(naAtom).toBeDefined();
    expect(naAtom?.formalCharge).toBe(1);
    expect(naAtom?.degree).toBe(0);
  });

  it("produces bit-for-bit identical 1024-bit Uint32Array fingerprints across SMILES atom orderings and explicit [H]", () => {
    const ethanolVariants = ["CCO", "OCC", "C(C)O", "[H]OCC", "C([H])([H])([H])CO"];
    const ref = computeMorganFingerprint(ethanolVariants[0]);
    expect(ref.bits).toBeInstanceOf(Uint32Array);
    expect(ref.bits).toHaveLength(32);
    expect(ref.nBits).toBe(1024);
    expect(ref.radius).toBe(2);

    for (const variant of ethanolVariants.slice(1)) {
      const fp = computeMorganFingerprint(variant);
      expect(Array.from(fp.bits)).toEqual(Array.from(ref.bits));
      expect(fp.uniqueFeatureHashes).toEqual(ref.uniqueFeatureHashes);
      expect(tanimotoSimilarity(ref, fp)).toBe(1);
      expect(diceSimilarity(ref, fp)).toBe(1);
    }

    // Aspirin traversed from acetyl methyl vs from carboxylic hydroxyl
    const aspirinA = computeMorganFingerprint("CC(=O)Oc1ccccc1C(=O)O");
    const aspirinB = computeMorganFingerprint("OC(=O)c1ccccc1OC(C)=O");
    expect(Array.from(aspirinA.bits)).toEqual(Array.from(aspirinB.bits));
    expect(tanimotoSimilarity(aspirinA, aspirinB)).toBe(1);
  });

  it("normalizes Kekulé and lowercase aromatic Hückel rings while preserving non-aromatic quinones and alicyclics", () => {
    expect(
      tanimotoSimilarity(
        computeMorganFingerprint("c1ccccc1"),
        computeMorganFingerprint("C1=CC=CC=C1"),
      ),
    ).toBe(1);

    expect(
      tanimotoSimilarity(
        computeMorganFingerprint("c1ccc2ccccc2c1"),
        computeMorganFingerprint("C1=CC2=CC=CC=C2C=C1"),
      ),
    ).toBe(1);

    expect(
      tanimotoSimilarity(
        computeMorganFingerprint("c1cc[nH]c1"),
        computeMorganFingerprint("C1=CNC=C1"),
      ),
    ).toBe(1);

    // Non-aromatic 4-pi quinone and sp3 cyclohexane must remain distinct from aromatic benzene
    const benzene = computeMorganFingerprint("c1ccccc1");
    const quinone = computeMorganFingerprint("O=C1C=CC(=O)C=C1");
    const cyclohexane = computeMorganFingerprint("C1CCCCC1");
    expect(quinone.graph.atoms.every((a) => !a.isAromatic)).toBe(true);
    expect(tanimotoSimilarity(benzene, quinone)).toBeLessThan(0.25);
    expect(tanimotoSimilarity(benzene, cyclohexane)).toBe(0);
  });

  it("collapses symmetric benzene shells to 3 unique features and distinguishes ortho/meta/para regioisomers at r=2", () => {
    const benzene = computeMorganFingerprint("c1ccccc1", { radius: 2, nBits: 1024 });
    // Symmetry requires exactly 1 unique invariant per radius shell r = 0, 1, 2
    expect(benzene.uniqueFeatureHashes).toHaveLength(3);

    // At r = 0, ortho-, meta-, and para-xylene share the exact same set of atom types (CH3, ipso-c, aromatic cH)
    const orthoR0 = computeMorganFingerprint("Cc1ccccc1C", { radius: 0 });
    const metaR0 = computeMorganFingerprint("Cc1cccc(C)c1", { radius: 0 });
    const paraR0 = computeMorganFingerprint("Cc1ccc(C)cc1", { radius: 0 });
    expect(tanimotoSimilarity(orthoR0, metaR0)).toBe(1);
    expect(tanimotoSimilarity(metaR0, paraR0)).toBe(1);

    // At r = 2 (ECFP4), circular topological neighborhoods cleanly distinguish all three regioisomers
    const orthoR2 = computeMorganFingerprint("Cc1ccccc1C", { radius: 2 });
    const metaR2 = computeMorganFingerprint("Cc1cccc(C)c1", { radius: 2 });
    const paraR2 = computeMorganFingerprint("Cc1ccc(C)cc1", { radius: 2 });
    expect(tanimotoSimilarity(orthoR2, metaR2)).toBeLessThan(1);
    expect(tanimotoSimilarity(metaR2, paraR2)).toBeLessThan(1);
    expect(tanimotoSimilarity(orthoR2, paraR2)).toBeLessThan(1);
  });

  it("satisfies exact Tanimoto/Dice algebraic relations and the Soergel metric triangle inequality", () => {
    expect(popcount32(0x00000000)).toBe(0);
    expect(popcount32(0xffffffff)).toBe(32);
    expect(popcount32(0xf0f0aa55)).toBe(16);
    expect(fnv1aMurmur32([1, 2, 3])).toBe(fnv1aMurmur32([1, 2, 3]));
    expect(fnv1aMurmur32([1, 2, 3])).not.toBe(fnv1aMurmur32([1, 2, 4]));

    // Hand-verifiable raw Uint32Array check: |A| = 5, |B| = 4, |A ∩ B| = 3, |A ∪ B| = 6
    const vecA = new Uint32Array([0b11111, 0]);
    const vecB = new Uint32Array([0b00111, 0b00001]);
    const cmp = compareFingerprints(vecA, vecB);
    expect(cmp.bitsA).toBe(5);
    expect(cmp.bitsB).toBe(4);
    expect(cmp.commonOnBits).toBe(3);
    expect(cmp.unionOnBits).toBe(6);
    expect(cmp.tanimoto).toBeCloseTo(3 / 6, 12);
    expect(cmp.dice).toBeCloseTo(6 / 9, 12);

    // Verify D = 2T / (1 + T) and metric triangle inequality d(A,C) <= d(A,B) + d(B,C)
    const fp1 = computeMorganFingerprint("CC(=O)Nc1ccc(O)cc1"); // Paracetamol
    const fp2 = computeMorganFingerprint("CC(=O)Nc1ccc(OCC)cc1"); // Phenacetin
    const fp3 = computeMorganFingerprint("CC(C)Cc1ccc(cc1)C(C)C(=O)O"); // Ibuprofen

    const pair12 = compareFingerprints(fp1, fp2);
    const pair23 = compareFingerprints(fp2, fp3);
    const pair13 = compareFingerprints(fp1, fp3);

    expect(pair12.dice).toBeCloseTo((2 * pair12.tanimoto) / (1 + pair12.tanimoto), 12);
    expect(pair12.dice).toBeGreaterThanOrEqual(pair12.tanimoto);
    expect(pair13.tanimotoDistance).toBeLessThanOrEqual(
      pair12.tanimotoDistance + pair23.tanimotoDistance + 1e-12,
    );
  });

  it("ranks medicinal chemistry structural analogs in chemically monotonic order", () => {
    const aspirin = computeMorganFingerprint("CC(=O)Oc1ccccc1C(=O)O");
    const methylSalicylate = computeMorganFingerprint("COC(=O)c1ccccc1O");
    const salicylicAcid = computeMorganFingerprint("Oc1ccccc1C(=O)O");
    const benzoicAcid = computeMorganFingerprint("OC(=O)c1ccccc1");
    const benzene = computeMorganFingerprint("c1ccccc1");
    const octane = computeMorganFingerprint("CCCCCCCC");

    const simSalicylic = tanimotoSimilarity(aspirin, salicylicAcid);
    const simBenzoic = tanimotoSimilarity(aspirin, benzoicAcid);
    const simBenzene = tanimotoSimilarity(aspirin, benzene);
    const simOctane = tanimotoSimilarity(aspirin, octane);

    expect(simSalicylic).toBeGreaterThan(simBenzoic);
    expect(simBenzoic).toBeGreaterThan(simBenzene);
    expect(simBenzene).toBeGreaterThan(simOctane);
    expect(tanimotoSimilarity(salicylicAcid, methylSalicylate)).toBeGreaterThan(0.45);
  });

  it("computes symmetric N x N Tanimoto and Dice similarity matrices with accurate summary statistics", () => {
    const library = [
      { id: "caffeine", smiles: "Cn1cnc2c1c(=O)n(C)c(=O)n2C" },
      { id: "theophylline", smiles: "Cn1c2c(c(=O)n(C)c1=O)[nH]cn2" },
      { id: "aspirin", smiles: "CC(=O)Oc1ccccc1C(=O)O" },
      { id: "ethanol", smiles: "CCO" },
    ];

    const res = computeSimilarityMatrix(library);
    expect(res.ids).toEqual(["caffeine", "theophylline", "aspirin", "ethanol"]);
    expect(res.tanimotoMatrix).toHaveLength(4);
    expect(res.diceMatrix).toHaveLength(4);

    const offDiag: number[] = [];
    for (let i = 0; i < 4; i++) {
      expect(res.tanimotoMatrix[i][i]).toBe(1);
      expect(res.diceMatrix[i][i]).toBe(1);
      for (let j = i + 1; j < 4; j++) {
        expect(res.tanimotoMatrix[i][j]).toBeCloseTo(res.tanimotoMatrix[j][i], 12);
        expect(res.diceMatrix[i][j]).toBeCloseTo(res.diceMatrix[j][i], 12);
        expect(res.diceMatrix[i][j]).toBeGreaterThanOrEqual(res.tanimotoMatrix[i][j]);
        offDiag.push(res.tanimotoMatrix[i][j]);
      }
    }

    const expectedMean = offDiag.reduce((s, v) => s + v, 0) / offDiag.length;
    expect(res.meanPairwiseTanimoto).toBeCloseTo(expectedMean, 12);
    expect(res.minPairwiseTanimoto).toBeCloseTo(Math.min(...offDiag), 12);
    expect(res.maxPairwiseTanimoto).toBeCloseTo(Math.max(...offDiag), 12);
  });

  it("groups distinct chemotypes and isolates outliers via Taylor-Butina leader-follower clustering", () => {
    const dataset = [
      // Linear aliphatic alcohols (4 highly similar homologs)
      { id: "hexanol", smiles: "CCCCCCO" },
      { id: "heptanol", smiles: "CCCCCCCO" },
      { id: "octanol", smiles: "CCCCCCCCO" },
      { id: "nonanol", smiles: "CCCCCCCCCO" },
      // Para-substituted acetanilides (3 close analogs)
      { id: "paracetamol", smiles: "CC(=O)Nc1ccc(O)cc1" },
      { id: "phenacetin", smiles: "CC(=O)Nc1ccc(OCC)cc1" },
      { id: "methacetin", smiles: "CC(=O)Nc1ccc(OC)cc1" },
      // Unrelated inorganic coordination outlier
      { id: "cisplatin", smiles: "Cl[Pt](Cl)([NH3])[NH3]" },
    ];

    const clustered = butinaCluster(dataset, { similarityCutoff: 0.45 });

    expect(clustered.clusterCount).toBe(3);
    expect(clustered.singletonCount).toBe(1);
    expect(clustered.trueSingletonCount).toBe(1);
    expect(clustered.clusterAssignments).toHaveLength(dataset.length);

    // Largest cluster (size 4): aliphatic alcohols; second cluster (size 3): acetanilides; third (size 1): cisplatin
    expect(clustered.clusters[0].size).toBe(4);
    expect(new Set(clustered.clusters[0].memberIds)).toEqual(
      new Set(["hexanol", "heptanol", "octanol", "nonanol"]),
    );

    expect(clustered.clusters[1].size).toBe(3);
    expect(new Set(clustered.clusters[1].memberIds)).toEqual(
      new Set(["paracetamol", "phenacetin", "methacetin"]),
    );

    expect(clustered.clusters[2].size).toBe(1);
    expect(clustered.clusters[2].centroidId).toBe("cisplatin");
    expect(clustered.clusters[2].isSingleton).toBe(true);
    expect(clustered.clusters[2].isTrueSingleton).toBe(true);

    // Verify core Butina sphere-exclusion guarantee: every follower has T(centroid, member) >= cutoff
    for (const cluster of clustered.clusters) {
      for (const memberIdx of cluster.memberIndices) {
        expect(clustered.matrix.tanimotoMatrix[cluster.centroidIndex][memberIdx]).toBeGreaterThanOrEqual(
          clustered.similarityCutoff - 1e-12,
        );
      }
    }
  });

  it("validates options and rejects malformed SMILES cleanly", () => {
    expect(() => parseSmilesGraph("   ")).toThrow(/empty/i);
    expect(() => parseSmilesGraph("C(CO")).toThrow(/Unclosed '\('/);
    expect(() => parseSmilesGraph("CC)O")).toThrow(/Unmatched '\)'/);
    expect(() => parseSmilesGraph("c1ccccc")).toThrow(/Unclosed ring/);
    expect(() => parseSmilesGraph("[CH3")).toThrow(/Unclosed '\['/);
    expect(() => computeMorganFingerprint("CCO", { radius: -1 })).toThrow(/radius/i);
    expect(() => computeMorganFingerprint("CCO", { nBits: 1000 })).toThrow(/multiple of 32/i);
    expect(() => compareFingerprints(new Uint32Array(32), new Uint32Array(64))).toThrow(/mismatch/i);
    expect(() => butinaCluster(["CCO"], { similarityCutoff: 1.5 })).toThrow(/similarityCutoff/i);
  });
});
