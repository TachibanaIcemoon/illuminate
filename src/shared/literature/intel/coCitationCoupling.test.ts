import { describe, expect, it } from "vitest";
import {
  computeBibliographicCoupling,
  computeCoCitationMatrix,
  computeNewmanModularity,
  computeSimilarityWeights,
  runGreedyModularityClustering,
  type PaperWithReferences,
} from "./coCitationCoupling.js";

describe("Bibliographic Coupling & Co-Citation Network Matrix Engine", () => {
  it("1. handles empty, single-paper, and empty-bibliography edge cases deterministically", () => {
    const emptyCoupling = computeBibliographicCoupling([]);
    expect(emptyCoupling.nodeIds).toEqual([]);
    expect(emptyCoupling.edges).toEqual([]);
    expect(emptyCoupling.clusters).toEqual([]);
    expect(emptyCoupling.clusterLabels).toEqual({});
    expect(emptyCoupling.modularity).toBe(0);
    expect(emptyCoupling.totalDistinctReferences).toBe(0);

    const emptyCoCit = computeCoCitationMatrix([]);
    expect(emptyCoCit.nodeIds).toEqual([]);
    expect(emptyCoCit.edges).toEqual([]);
    expect(emptyCoCit.clusters).toEqual([]);
    expect(emptyCoCit.modularity).toBe(0);
    expect(emptyCoCit.totalCitingPapers).toBe(0);

    const singlePaper: PaperWithReferences[] = [
      { id: "P1", title: "Solo Paper", year: 2025, references: ["R1", "R2"] },
    ];
    const soloCoupling = computeBibliographicCoupling(singlePaper);
    expect(soloCoupling.nodes).toHaveLength(1);
    expect(soloCoupling.nodes[0]?.referenceCount).toBe(2);
    expect(soloCoupling.nodes[0]?.degree).toBe(0);
    expect(soloCoupling.edges).toHaveLength(0);
    expect(soloCoupling.clusterLabels).toEqual({ P1: "cluster-1" });
    expect(soloCoupling.modularity).toBe(0);

    // A single paper citing R1 and R2 creates a connected co-citation dyad
    const soloCoCit = computeCoCitationMatrix(singlePaper);
    expect(soloCoCit.nodeIds).toEqual(["R1", "R2"]);
    expect(soloCoCit.edges).toHaveLength(1);
    expect(soloCoCit.edges[0]?.rawOverlap).toBe(1);
    expect(soloCoCit.edges[0]?.saltonCosine).toBeCloseTo(1, 12);
    expect(soloCoCit.edges[0]?.jaccard).toBeCloseTo(1, 12);
    expect(soloCoCit.edges[0]?.associationStrength).toBeCloseTo(1, 12);
    expect(soloCoCit.clusterLabels.R1).toBe("cluster-1");
    expect(soloCoCit.clusterLabels.R2).toBe("cluster-1");
  });

  it("2. computes exact raw overlap, Salton cosine, Jaccard, and Association Strength for bibliographic coupling", () => {
    const papers: PaperWithReferences[] = [
      { id: "P1", references: ["R1", "R2", "R3", "R4"] }, // |R| = 4
      { id: "P2", references: ["R2", "R3", "R5"] }, // |R| = 3
      { id: "P3", references: ["R4", "R5"] }, // |R| = 2
    ];

    const res = computeBibliographicCoupling(papers);
    expect(res.nodeIds).toEqual(["P1", "P2", "P3"]);
    expect(res.totalDistinctReferences).toBe(5);
    expect(res.edges).toHaveLength(3);

    // Pair (P1, P2): overlap = 2 ({R2, R3}), s1 = 4, s2 = 3
    expect(res.rawOverlapMatrix[0]?.[1]).toBe(2);
    expect(res.saltonCosineMatrix[0]?.[1]).toBeCloseTo(2 / Math.sqrt(12), 12);
    expect(res.jaccardMatrix[0]?.[1]).toBeCloseTo(2 / 5, 12);
    expect(res.associationStrengthMatrix[0]?.[1]).toBeCloseTo(2 / 12, 12);

    // Pair (P1, P3): overlap = 1 ({R4}), s1 = 4, s3 = 2
    expect(res.rawOverlapMatrix[0]?.[2]).toBe(1);
    expect(res.saltonCosineMatrix[0]?.[2]).toBeCloseTo(1 / Math.sqrt(8), 12);
    expect(res.jaccardMatrix[0]?.[2]).toBeCloseTo(1 / 5, 12);
    expect(res.associationStrengthMatrix[0]?.[2]).toBeCloseTo(1 / 8, 12);

    // Pair (P2, P3): overlap = 1 ({R5}), s2 = 3, s3 = 2
    expect(res.rawOverlapMatrix[1]?.[2]).toBe(1);
    expect(res.saltonCosineMatrix[1]?.[2]).toBeCloseTo(1 / Math.sqrt(6), 12);
    expect(res.jaccardMatrix[1]?.[2]).toBeCloseTo(1 / 4, 12);
    expect(res.associationStrengthMatrix[1]?.[2]).toBeCloseTo(1 / 6, 12);

    // Symmetry, hollow zero diagonal, and universal ordering 0 < AS <= Jaccard <= Cosine <= 1
    for (let i = 0; i < 3; i++) {
      expect(res.rawOverlapMatrix[i]?.[i]).toBe(0);
      expect(res.saltonCosineMatrix[i]?.[i]).toBe(0);
      expect(res.jaccardMatrix[i]?.[i]).toBe(0);
      expect(res.associationStrengthMatrix[i]?.[i]).toBe(0);
      for (let j = i + 1; j < 3; j++) {
        const asWeight = res.associationStrengthMatrix[i]![j]!;
        const jacWeight = res.jaccardMatrix[i]![j]!;
        const cosWeight = res.saltonCosineMatrix[i]![j]!;
        expect(asWeight).toBeCloseTo(res.associationStrengthMatrix[j]![i]!, 12);
        expect(jacWeight).toBeCloseTo(res.jaccardMatrix[j]![i]!, 12);
        expect(cosWeight).toBeCloseTo(res.saltonCosineMatrix[j]![i]!, 12);
        expect(asWeight).toBeGreaterThan(0);
        expect(asWeight).toBeLessThanOrEqual(jacWeight + 1e-12);
        expect(jacWeight).toBeLessThanOrEqual(cosWeight + 1e-12);
        expect(cosWeight).toBeLessThanOrEqual(1);
      }
    }
  });

  it("3. projects exact co-citation matrices and satisfies bipartite combinatorial duality", () => {
    const corpus: PaperWithReferences[] = [
      { id: "P1", references: ["RefA", "RefB", "RefC"] },
      { id: "P2", references: ["RefA", "RefB"] },
      { id: "P3", references: ["RefB", "RefC", "RefD"] },
      { id: "P4", references: ["RefC", "RefD"] },
    ];

    const coupling = computeBibliographicCoupling(corpus);
    const coCit = computeCoCitationMatrix(corpus);

    expect(coCit.nodeIds).toEqual(["RefA", "RefB", "RefC", "RefD"]);
    expect(coCit.totalCitingPapers).toBe(4);

    // Citation counts: RefA=2 (P1,P2), RefB=3 (P1,P2,P3), RefC=3 (P1,P3,P4), RefD=2 (P3,P4)
    const idxA = coCit.nodeIndexById.RefA!;
    const idxB = coCit.nodeIndexById.RefB!;
    const idxC = coCit.nodeIndexById.RefC!;
    const idxD = coCit.nodeIndexById.RefD!;

    expect(coCit.nodes[idxA]?.citationCount).toBe(2);
    expect(coCit.nodes[idxB]?.citationCount).toBe(3);
    expect(coCit.nodes[idxC]?.citationCount).toBe(3);
    expect(coCit.nodes[idxD]?.citationCount).toBe(2);

    // Co-citation (RefA, RefB): co-cited by P1, P2 -> overlap=2, sA=2, sB=3
    expect(coCit.rawOverlapMatrix[idxA]?.[idxB]).toBe(2);
    expect(coCit.saltonCosineMatrix[idxA]?.[idxB]).toBeCloseTo(
      2 / Math.sqrt(6),
      12,
    );
    expect(coCit.jaccardMatrix[idxA]?.[idxB]).toBeCloseTo(2 / 3, 12);
    expect(coCit.associationStrengthMatrix[idxA]?.[idxB]).toBeCloseTo(
      2 / 6,
      12,
    );

    // RefA and RefD are never co-cited together
    expect(coCit.rawOverlapMatrix[idxA]?.[idxD]).toBe(0);
    expect(coCit.saltonCosineMatrix[idxA]?.[idxD]).toBe(0);

    // Combinatorial duality 1: sum_{u<v} cocit(u,v) === sum_p C(|R_p|, 2)
    const totalCoCitUnits = coCit.edges.reduce(
      (acc, e) => acc + e.rawOverlap,
      0,
    );
    const expectedFromPaperSizes = coupling.nodes.reduce(
      (acc, p) => acc + (p.referenceCount * (p.referenceCount - 1)) / 2,
      0,
    );
    expect(totalCoCitUnits).toBe(expectedFromPaperSizes);

    // Combinatorial duality 2: sum_{i<j} coupling(i,j) === sum_r C(cit(r), 2)
    const totalCouplingUnits = coupling.edges.reduce(
      (acc, e) => acc + e.rawOverlap,
      0,
    );
    const expectedFromRefCitations = coCit.nodes.reduce(
      (acc, r) => acc + (r.citationCount * (r.citationCount - 1)) / 2,
      0,
    );
    expect(totalCouplingUnits).toBe(expectedFromRefCitations);
  });

  it("4. separates distinct research fields connected by a weak review bridge into clean modularity clusters", () => {
    // Field 1: Electrocatalytic HMF oxidation (E1..E4 citing RE1..RE4)
    // Field 2: Photocatalytic CO2 reduction (L1..L4 citing RL1..RL4)
    // Bridge: E4 and L1 both cite 1 general handbook reference R_BRIDGE
    const corpus: PaperWithReferences[] = [
      { id: "E1", references: ["RE1", "RE2", "RE3", "RE4"] },
      { id: "E2", references: ["RE1", "RE2", "RE3", "RE4"] },
      { id: "E3", references: ["RE1", "RE2", "RE3"] },
      { id: "E4", references: ["RE2", "RE3", "RE4", "R_BRIDGE"] },
      { id: "L1", references: ["RL1", "RL2", "RL3", "R_BRIDGE"] },
      { id: "L2", references: ["RL1", "RL2", "RL3", "RL4"] },
      { id: "L3", references: ["RL1", "RL2", "RL4"] },
      { id: "L4", references: ["RL1", "RL3", "RL4"] },
    ];

    const coupling = computeBibliographicCoupling(corpus);
    expect(coupling.clusters).toHaveLength(2);
    expect(coupling.modularity).toBeGreaterThan(0.35);

    const eLabel = coupling.clusterLabels.E1;
    const lLabel = coupling.clusterLabels.L1;
    expect(eLabel).toBeDefined();
    expect(lLabel).toBeDefined();
    expect(eLabel).not.toBe(lLabel);
    for (const id of ["E1", "E2", "E3", "E4"]) {
      expect(coupling.clusterLabels[id]).toBe(eLabel);
    }
    for (const id of ["L1", "L2", "L3", "L4"]) {
      expect(coupling.clusterLabels[id]).toBe(lLabel);
    }

    const coCit = computeCoCitationMatrix(corpus);
    expect(coCit.modularity).toBeGreaterThan(0.3);
    const reLabel = coCit.clusterLabels.RE1;
    const rlLabel = coCit.clusterLabels.RL1;
    expect(reLabel).not.toBe(rlLabel);
    for (const ref of ["RE1", "RE2", "RE3", "RE4"]) {
      expect(coCit.clusterLabels[ref]).toBe(reLabel);
    }
    for (const ref of ["RL1", "RL2", "RL3", "RL4"]) {
      expect(coCit.clusterLabels[ref]).toBe(rlLabel);
    }
  });

  it("5. matches exact analytical Newman modularity Q = 5/14 on two bridged K3 triangles", () => {
    const nodeIds = ["A", "B", "C", "D", "E", "F"];
    // Two triangles {A,B,C} and {D,E,F} with unit weights + single bridge C-D (m = 7)
    const adj = [
      [0, 1, 1, 0, 0, 0],
      [1, 0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0, 0],
      [0, 0, 1, 0, 1, 1],
      [0, 0, 0, 1, 0, 1],
      [0, 0, 0, 1, 1, 0],
    ];

    const res = runGreedyModularityClustering(nodeIds, adj);
    expect(res.clusters).toHaveLength(2);
    expect(res.clusters[0]?.memberIds).toEqual(["A", "B", "C"]);
    expect(res.clusters[1]?.memberIds).toEqual(["D", "E", "F"]);
    expect(res.modularity).toBeCloseTo(5 / 14, 12);
    expect(
      computeNewmanModularity(adj, res.clusterIdByNodeIndex, 1.0),
    ).toBeCloseTo(5 / 14, 12);
  });

  it("6. deduplicates intra-paper references, merges duplicate paper IDs, and supports caseInsensitiveRefs", () => {
    const noisyCorpus: PaperWithReferences[] = [
      {
        id: " P1 ",
        title: "First segment",
        references: [" 10.1021/JACS.001 ", "10.1021/jacs.001", "", "   "],
      },
      {
        id: "P1",
        year: 2024,
        references: ["10.1021/jacs.002"],
      },
      {
        id: "P2",
        references: ["10.1021/jacs.001", "10.1021/JACS.002"],
      },
    ];

    const res = computeBibliographicCoupling(noisyCorpus, {
      caseInsensitiveRefs: true,
    });

    expect(res.nodes).toHaveLength(2);
    expect(res.nodes[0]?.id).toBe("P1");
    expect(res.nodes[0]?.title).toBe("First segment");
    expect(res.nodes[0]?.year).toBe(2024);
    expect(res.nodes[0]?.referenceCount).toBe(2);
    expect(res.totalDistinctReferences).toBe(2);

    expect(res.edges).toHaveLength(1);
    expect(res.edges[0]?.rawOverlap).toBe(2);
    expect(res.edges[0]?.saltonCosine).toBeCloseTo(1, 12);
    expect(res.edges[0]?.jaccard).toBeCloseTo(1, 12);
    expect(res.edges[0]?.associationStrength).toBeCloseTo(0.5, 12);

    // Invalid/zero helper guards
    expect(computeSimilarityWeights(0, 5, 5)).toEqual({
      rawOverlap: 0,
      saltonCosine: 0,
      jaccard: 0,
      associationStrength: 0,
    });
  });

  it("7. honors minRawOverlap, minCitations, and alternative clusterWeightMetric configurations", () => {
    const corpus: PaperWithReferences[] = [
      { id: "P1", references: ["R1", "R2", "R_NOISE_1"] },
      { id: "P2", references: ["R1", "R2", "R_WEAK"] },
      { id: "P3", references: ["R3", "R4", "R_WEAK"] },
      { id: "P4", references: ["R3", "R4", "R_NOISE_2"] },
    ];

    // With minRawOverlap = 2, the 1-ref R_WEAK bridge between P2 and P3 is pruned
    const prunedCoupling = computeBibliographicCoupling(corpus, {
      minRawOverlap: 2,
      clusterWeightMetric: "saltonCosine",
    });
    expect(prunedCoupling.clusterWeightMetric).toBe("saltonCosine");
    expect(prunedCoupling.edges).toHaveLength(2);
    expect(prunedCoupling.rawOverlapMatrix[1]?.[2]).toBe(0);
    expect(prunedCoupling.clusters).toHaveLength(2);
    expect(prunedCoupling.modularity).toBeCloseTo(0.5, 12);

    // With minCitations = 2, once-cited R_NOISE_1 and R_NOISE_2 are excluded from co-citation nodes
    const filteredCoCit = computeCoCitationMatrix(corpus, {
      minCitations: 2,
      minRawOverlap: 2,
      clusterWeightMetric: "jaccard",
    });
    expect(filteredCoCit.nodeIds).toEqual(["R1", "R2", "R3", "R4", "R_WEAK"]);
    expect(filteredCoCit.edges).toHaveLength(2);
    expect(filteredCoCit.clusters).toHaveLength(3); // {R1,R2}, {R3,R4}, and isolated {R_WEAK}
  });

  it("8. guarantees permutation invariance of co-citation matrices and modularity cluster assignments", () => {
    const original: PaperWithReferences[] = [
      { id: "A1", references: ["X3", "X1", "X2"] },
      { id: "A2", references: ["X1", "X2", "X4"] },
      { id: "A3", references: ["X2", "X3", "X4"] },
      { id: "B1", references: ["Y1", "Y2", "Y3"] },
      { id: "B2", references: ["Y3", "Y1", "Y4"] },
      { id: "B3", references: ["Y2", "Y4", "X4"] },
    ];

    const permuted: PaperWithReferences[] = [
      { id: "B2", references: ["Y4", "Y1", "Y3"] },
      { id: "A3", references: ["X4", "X3", "X2"] },
      { id: "B3", references: ["X4", "Y2", "Y4"] },
      { id: "A1", references: ["X2", "X1", "X3"] },
      { id: "B1", references: ["Y3", "Y2", "Y1"] },
      { id: "A2", references: ["X4", "X2", "X1"] },
    ];

    const coCit1 = computeCoCitationMatrix(original);
    const coCit2 = computeCoCitationMatrix(permuted);
    expect(coCit2.nodeIds).toEqual(coCit1.nodeIds);
    expect(coCit2.matrices).toEqual(coCit1.matrices);
    expect(coCit2.clusterLabels).toEqual(coCit1.clusterLabels);
    expect(coCit2.modularity).toBeCloseTo(coCit1.modularity, 12);

    const coup1 = computeBibliographicCoupling(original);
    const coup2 = computeBibliographicCoupling(permuted);
    expect(coup2.modularity).toBeCloseTo(coup1.modularity, 12);
    expect(coup2.clusterLabels).toEqual(coup1.clusterLabels);
  });
});
