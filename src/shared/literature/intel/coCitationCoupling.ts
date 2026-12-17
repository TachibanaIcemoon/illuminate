/**
 * Bibliographic Coupling & Co-Citation Network Matrix Engine
 *
 * Pure deterministic implementation of:
 * 1. Kessler (1963) Bibliographic Coupling projection (`B * B^T`, hollow network adjacency)
 * 2. Small (1973) Co-Citation Network projection (`B^T * B`, hollow network adjacency)
 * 3. van Eck & Waltman (2009) direct similarity normalizations:
 *    - Raw overlap: `c_ij = |S_i ∩ S_j|`
 *    - Salton's cosine: `c_ij / sqrt(s_i * s_j)`
 *    - Jaccard index: `c_ij / (s_i + s_j - c_ij)`
 *    - Association Strength: `c_ij / (s_i * s_j)`
 * 4. Clauset–Newman–Moore (2004) / Newman (2004) weighted greedy modularity
 *    community detection (`Q` maximization) with deterministic tie-breaking.
 */

// ============================================================================
// Public Types & Interfaces
// ============================================================================

export interface PaperWithReferences {
  /** Unique identifier of the citing paper (e.g., paper ID, DOI, or citation key). */
  readonly id: string;
  /** Optional human-readable paper title. */
  readonly title?: string;
  /** Optional publication year. */
  readonly year?: number;
  /** Identifiers of references cited by this paper. */
  readonly references: readonly string[];
}

export type ClusterWeightMetric =
  | "rawOverlap"
  | "saltonCosine"
  | "jaccard"
  | "associationStrength";

export interface NetworkCouplingOptions {
  /**
   * Minimum shared count (`>= 1`) required to retain an edge in the network matrix
   * and modularity clustering. Defaults to `1`.
   */
  readonly minRawOverlap?: number;
  /**
   * Similarity weight matrix used for greedy modularity maximization.
   * Defaults to `"associationStrength"` (van Eck & Waltman bibliometric standard).
   */
  readonly clusterWeightMetric?: ClusterWeightMetric;
  /**
   * Generalized Newman–Reichardt–Bornholdt modularity resolution parameter `gamma > 0`.
   * Defaults to `1.0` (standard Newman–Girvan modularity).
   */
  readonly resolution?: number;
  /**
   * Whether cited reference IDs should be matched case-insensitively (e.g. mixed-case DOIs),
   * retaining the first-seen trimmed casing as canonical display ID. Defaults to `false`.
   */
  readonly caseInsensitiveRefs?: boolean;
}

export interface CoCitationOptions extends NetworkCouplingOptions {
  /**
   * Minimum number of citing corpus papers (`>= 1`) required for a cited reference
   * to be included as a node in the co-citation matrix. Defaults to `1`.
   */
  readonly minCitations?: number;
}

export interface PairwiseSimilarityWeights {
  readonly rawOverlap: number;
  readonly saltonCosine: number;
  readonly jaccard: number;
  readonly associationStrength: number;
}

export interface NetworkMatrixBundle {
  readonly rawOverlap: readonly (readonly number[])[];
  readonly saltonCosine: readonly (readonly number[])[];
  readonly jaccard: readonly (readonly number[])[];
  readonly associationStrength: readonly (readonly number[])[];
}

export interface ModularityCluster {
  /** 1-based deterministic cluster identifier (`1..K`). */
  readonly clusterId: number;
  /** Canonical cluster label (`"cluster-1"`, `"cluster-2"`, ...). */
  readonly label: string;
  /** Number of nodes assigned to this cluster. */
  readonly size: number;
  /** Representative node with the highest weighted link strength in the cluster. */
  readonly leadNodeId: string;
  /** Node IDs belonging to this cluster (in canonical node order). */
  readonly memberIds: readonly string[];
  /** Sum of undirected edge weights strictly internal to this cluster. */
  readonly internalWeight: number;
}

export interface GreedyModularityResult {
  /** Newman–Girvan weighted modularity `Q` of the partition. */
  readonly modularity: number;
  /** 1-based cluster ID aligned with `nodeIds` index (`0..n-1`). */
  readonly clusterIdByNodeIndex: readonly number[];
  /** Cluster label aligned with `nodeIds` index (`0..n-1`). */
  readonly clusterLabelByNodeIndex: readonly string[];
  /** Map from node `id` to its deterministic cluster label (`"cluster-1"`, ...). */
  readonly clusterLabels: Readonly<Record<string, string>>;
  /** Ordered summary of detected modularity communities. */
  readonly clusters: readonly ModularityCluster[];
}

export interface BibliographicCouplingNode {
  readonly id: string;
  readonly index: number;
  readonly title?: string;
  readonly year?: number;
  /** Number of distinct cited references in this paper's bibliography. */
  readonly referenceCount: number;
  /** Number of coupled neighbor papers meeting `minRawOverlap`. */
  readonly degree: number;
  /** Total incident weight in the active `clusterWeightMetric` matrix. */
  readonly totalLinkStrength: number;
  /** 1-based greedy modularity cluster ID (`1..K`). */
  readonly clusterId: number;
  /** Deterministic greedy modularity cluster label (`"cluster-1"`, ...). */
  readonly clusterLabel: string;
}

export interface BibliographicCouplingEdge extends PairwiseSimilarityWeights {
  readonly source: string;
  readonly target: string;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  /** Lexicographically sorted reference IDs shared by `source` and `target`. */
  readonly sharedReferences: readonly string[];
}

export interface BibliographicCouplingResult {
  readonly kind: "bibliographic_coupling";
  readonly nodeIds: readonly string[];
  readonly nodeIndexById: Readonly<Record<string, number>>;
  readonly nodes: readonly BibliographicCouplingNode[];
  readonly edges: readonly BibliographicCouplingEdge[];
  readonly matrices: NetworkMatrixBundle;
  readonly rawOverlapMatrix: readonly (readonly number[])[];
  readonly saltonCosineMatrix: readonly (readonly number[])[];
  readonly jaccardMatrix: readonly (readonly number[])[];
  readonly associationStrengthMatrix: readonly (readonly number[])[];
  readonly clusterLabels: Readonly<Record<string, string>>;
  readonly clusters: readonly ModularityCluster[];
  readonly modularity: number;
  readonly clusterWeightMetric: ClusterWeightMetric;
  readonly totalDistinctReferences: number;
}

export interface CoCitationNode {
  readonly id: string;
  readonly index: number;
  /** Number of distinct corpus papers citing this reference. */
  readonly citationCount: number;
  /** Lexicographically sorted IDs of corpus papers citing this reference. */
  readonly citingPaperIds: readonly string[];
  /** Number of co-cited neighbor references meeting `minRawOverlap`. */
  readonly degree: number;
  /** Total incident weight in the active `clusterWeightMetric` matrix. */
  readonly totalLinkStrength: number;
  /** 1-based greedy modularity cluster ID (`1..K`). */
  readonly clusterId: number;
  /** Deterministic greedy modularity cluster label (`"cluster-1"`, ...). */
  readonly clusterLabel: string;
}

export interface CoCitationEdge extends PairwiseSimilarityWeights {
  readonly source: string;
  readonly target: string;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  /** Lexicographically sorted citing paper IDs that co-cited `source` and `target`. */
  readonly coCitingPapers: readonly string[];
}

export interface CoCitationMatrixResult {
  readonly kind: "co_citation";
  readonly nodeIds: readonly string[];
  readonly nodeIndexById: Readonly<Record<string, number>>;
  readonly nodes: readonly CoCitationNode[];
  readonly edges: readonly CoCitationEdge[];
  readonly matrices: NetworkMatrixBundle;
  readonly rawOverlapMatrix: readonly (readonly number[])[];
  readonly saltonCosineMatrix: readonly (readonly number[])[];
  readonly jaccardMatrix: readonly (readonly number[])[];
  readonly associationStrengthMatrix: readonly (readonly number[])[];
  readonly clusterLabels: Readonly<Record<string, string>>;
  readonly clusters: readonly ModularityCluster[];
  readonly modularity: number;
  readonly clusterWeightMetric: ClusterWeightMetric;
  readonly totalCitingPapers: number;
}

// ============================================================================
// Deterministic Utilities & Similarity Kernel
// ============================================================================

const EPSILON = 1e-12;

/**
 * Locale-independent code-point string comparator for 100% deterministic sorting.
 */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function cleanZero(value: number): number {
  return !Number.isFinite(value) || Math.abs(value) < 1e-15 ? 0 : value;
}

function createZeroMatrix(size: number): number[][] {
  const matrix: number[][] = new Array(size);
  for (let i = 0; i < size; i++) {
    matrix[i] = new Array<number>(size).fill(0);
  }
  return matrix;
}

/**
 * Computes the four canonical bibliometric similarity weights from set cardinalities:
 * - `rawOverlap` = `|A ∩ B|`
 * - `saltonCosine` = `|A ∩ B| / sqrt(|A| * |B|)`
 * - `jaccard` = `|A ∩ B| / (|A| + |B| - |A ∩ B|)`
 * - `associationStrength` = `|A ∩ B| / (|A| * |B|)` (van Eck & Waltman, 2009)
 */
export function computeSimilarityWeights(
  rawOverlap: number,
  countA: number,
  countB: number,
): PairwiseSimilarityWeights {
  if (
    !Number.isFinite(rawOverlap) ||
    !Number.isFinite(countA) ||
    !Number.isFinite(countB) ||
    rawOverlap <= 0 ||
    countA <= 0 ||
    countB <= 0
  ) {
    return {
      rawOverlap: 0,
      saltonCosine: 0,
      jaccard: 0,
      associationStrength: 0,
    };
  }

  const saltonCosine = clamp01(rawOverlap / Math.sqrt(countA * countB));
  const unionCount = countA + countB - rawOverlap;
  const jaccard = unionCount > 0 ? clamp01(rawOverlap / unionCount) : 0;
  const associationStrength = clamp01(rawOverlap / (countA * countB));

  return {
    rawOverlap,
    saltonCosine,
    jaccard,
    associationStrength,
  };
}

// ============================================================================
// Corpus Normalization
// ============================================================================

interface NormalizedPaper {
  readonly id: string;
  title?: string;
  year?: number;
  readonly refSet: Set<string>;
}

interface NormalizedCorpus {
  readonly papers: readonly NormalizedPaper[];
  readonly distinctRefIds: readonly string[];
}

function normalizeCorpus(
  papersWithRefs: readonly PaperWithReferences[],
  caseInsensitiveRefs: boolean,
): NormalizedCorpus {
  if (!Array.isArray(papersWithRefs) || papersWithRefs.length === 0) {
    return { papers: [], distinctRefIds: [] };
  }

  const papers: NormalizedPaper[] = [];
  const paperById = new Map<string, NormalizedPaper>();
  const canonicalRefByKey = new Map<string, string>();

  for (const entry of papersWithRefs) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string") {
      continue;
    }
    const id = entry.id.trim();
    if (id.length === 0) {
      continue;
    }

    const trimmedTitle =
      typeof entry.title === "string" && entry.title.trim().length > 0
        ? entry.title.trim()
        : undefined;
    const validYear =
      typeof entry.year === "number" && Number.isFinite(entry.year)
        ? entry.year
        : undefined;

    let record = paperById.get(id);
    if (!record) {
      record = {
        id,
        title: trimmedTitle,
        year: validYear,
        refSet: new Set<string>(),
      };
      paperById.set(id, record);
      papers.push(record);
    } else {
      if (record.title === undefined && trimmedTitle !== undefined) {
        record.title = trimmedTitle;
      }
      if (record.year === undefined && validYear !== undefined) {
        record.year = validYear;
      }
    }

    if (Array.isArray(entry.references)) {
      for (const rawRef of entry.references) {
        if (typeof rawRef !== "string") {
          continue;
        }
        const trimmedRef = rawRef.trim();
        if (trimmedRef.length === 0) {
          continue;
        }
        const lookupKey = caseInsensitiveRefs
          ? trimmedRef.toLowerCase()
          : trimmedRef;
        let canonicalRef = canonicalRefByKey.get(lookupKey);
        if (canonicalRef === undefined) {
          canonicalRef = trimmedRef;
          canonicalRefByKey.set(lookupKey, canonicalRef);
        }
        record.refSet.add(canonicalRef);
      }
    }
  }

  const distinctRefIds = [...canonicalRefByKey.values()].sort(compareIds);
  return { papers, distinctRefIds };
}

function intersectSortedSets(
  setA: ReadonlySet<string>,
  setB: ReadonlySet<string>,
): string[] {
  const [smaller, larger] =
    setA.size <= setB.size ? [setA, setB] : [setB, setA];
  const shared: string[] = [];
  for (const item of smaller) {
    if (larger.has(item)) {
      shared.push(item);
    }
  }
  shared.sort(compareIds);
  return shared;
}

function selectWeightMatrix(
  matrices: NetworkMatrixBundle,
  metric: ClusterWeightMetric,
): readonly (readonly number[])[] {
  switch (metric) {
    case "rawOverlap":
      return matrices.rawOverlap;
    case "saltonCosine":
      return matrices.saltonCosine;
    case "jaccard":
      return matrices.jaccard;
    case "associationStrength":
      return matrices.associationStrength;
  }
}

// ============================================================================
// Clauset–Newman–Moore Weighted Greedy Modularity Maximization
// ============================================================================

/**
 * Evaluates exact Newman–Girvan weighted modularity `Q`:
 * `Q = (1 / 2m) * sum_{i,j} (w_ij - gamma * k_i * k_j / (2m)) * delta(c_i, c_j)`
 */
export function computeNewmanModularity(
  weightMatrix: readonly (readonly number[])[],
  communityByNodeIndex: readonly number[],
  resolution = 1.0,
): number {
  const n = weightMatrix.length;
  if (n === 0 || communityByNodeIndex.length !== n) {
    return 0;
  }
  const gamma =
    typeof resolution === "number" && Number.isFinite(resolution) && resolution > 0
      ? resolution
      : 1.0;

  const strengths = new Float64Array(n);
  let twoM = 0;
  for (let i = 0; i < n; i++) {
    const row = weightMatrix[i]!;
    let k = 0;
    for (let j = 0; j < n; j++) {
      const w = row[j] ?? 0;
      if (w > 0) {
        k += w;
      }
    }
    strengths[i] = k;
    twoM += k;
  }

  if (twoM <= 1e-15) {
    return 0;
  }

  let sum = 0;
  for (let i = 0; i < n; i++) {
    const ci = communityByNodeIndex[i];
    const row = weightMatrix[i]!;
    const ki = strengths[i]!;
    for (let j = 0; j < n; j++) {
      if (ci === communityByNodeIndex[j]) {
        const wij = Math.max(0, row[j] ?? 0);
        sum += wij - (gamma * ki * strengths[j]!) / twoM;
      }
    }
  }

  return cleanZero(sum / twoM);
}

/**
 * Runs deterministic Clauset–Newman–Moore (2004) greedy agglomerative modularity
 * maximization on an undirected non-negative weighted adjacency matrix.
 */
export function runGreedyModularityClustering(
  nodeIds: readonly string[],
  weightMatrix: readonly (readonly number[])[],
  itemCounts?: readonly number[],
  resolution = 1.0,
): GreedyModularityResult {
  const n = nodeIds.length;
  if (n === 0) {
    return {
      modularity: 0,
      clusterIdByNodeIndex: [],
      clusterLabelByNodeIndex: [],
      clusterLabels: {},
      clusters: [],
    };
  }

  const gamma =
    typeof resolution === "number" && Number.isFinite(resolution) && resolution > 0
      ? resolution
      : 1.0;

  const nodeStrengths = new Float64Array(n);
  let twoM = 0;
  for (let i = 0; i < n; i++) {
    const row = weightMatrix[i];
    let s = 0;
    if (row) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const w = row[j] ?? 0;
        if (Number.isFinite(w) && w > 0) {
          s += w;
        }
      }
    }
    nodeStrengths[i] = s;
    twoM += s;
  }

  const active = new Uint8Array(n).fill(1);
  const members: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const minMemberId: string[] = nodeIds.slice();

  if (twoM > 1e-15 && n > 1) {
    const a = new Float64Array(n);
    const eMatrix: Float64Array[] = new Array(n);

    for (let i = 0; i < n; i++) {
      a[i] = nodeStrengths[i]! / twoM;
      const eRow = new Float64Array(n);
      const wRow = weightMatrix[i];
      if (wRow) {
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const w = wRow[j] ?? 0;
          if (Number.isFinite(w) && w > 0) {
            eRow[j] = w / twoM;
          }
        }
      }
      eMatrix[i] = eRow;
    }

    for (let step = 0; step < n - 1; step++) {
      let bestC1 = -1;
      let bestC2 = -1;
      let bestDq = EPSILON;
      let bestPairLowId = "";
      let bestPairHighId = "";

      for (let c1 = 0; c1 < n; c1++) {
        if (!active[c1]) continue;
        const eRow1 = eMatrix[c1]!;
        const a1 = a[c1]!;
        const id1 = minMemberId[c1]!;

        for (let c2 = c1 + 1; c2 < n; c2++) {
          if (!active[c2]) continue;
          const e12 = eRow1[c2]!;
          if (e12 <= 0) continue;

          const dq = 2 * (e12 - gamma * a1 * a[c2]!);
          if (dq <= EPSILON) continue;

          const id2 = minMemberId[c2]!;
          const pairLow = compareIds(id1, id2) <= 0 ? id1 : id2;
          const pairHigh = compareIds(id1, id2) <= 0 ? id2 : id1;

          if (bestC1 === -1 || dq > bestDq + EPSILON) {
            bestC1 = c1;
            bestC2 = c2;
            bestDq = dq;
            bestPairLowId = pairLow;
            bestPairHighId = pairHigh;
          } else if (Math.abs(dq - bestDq) <= EPSILON) {
            const cmpLow = compareIds(pairLow, bestPairLowId);
            if (
              cmpLow < 0 ||
              (cmpLow === 0 && compareIds(pairHigh, bestPairHighId) < 0)
            ) {
              bestC1 = c1;
              bestC2 = c2;
              bestDq = dq;
              bestPairLowId = pairLow;
              bestPairHighId = pairHigh;
            }
          }
        }
      }

      if (bestC1 === -1 || bestC2 === -1) {
        break;
      }

      // Merge community bestC2 into bestC1
      const eRow1 = eMatrix[bestC1]!;
      const eRow2 = eMatrix[bestC2]!;
      eRow1[bestC1] = eRow1[bestC1]! + eRow2[bestC2]! + 2 * eRow1[bestC2]!;
      eRow1[bestC2] = 0;
      eRow2[bestC1] = 0;

      for (let d = 0; d < n; d++) {
        if (d === bestC1 || d === bestC2 || !active[d]) continue;
        const combined = eRow1[d]! + eRow2[d]!;
        eRow1[d] = combined;
        eMatrix[d]![bestC1] = combined;
        eMatrix[d]![bestC2] = 0;
        eRow2[d] = 0;
      }

      a[bestC1] = a[bestC1]! + a[bestC2]!;
      members[bestC1]!.push(...members[bestC2]!);
      if (compareIds(minMemberId[bestC2]!, minMemberId[bestC1]!) < 0) {
        minMemberId[bestC1] = minMemberId[bestC2]!;
      }
      active[bestC2] = 0;
    }
  }

  interface RawClusterSummary {
    readonly memberIndices: readonly number[];
    readonly memberIds: readonly string[];
    readonly lexMinId: string;
    readonly leadNodeId: string;
    readonly internalWeight: number;
    readonly totalStrength: number;
    readonly totalItemCount: number;
  }

  const rawClusters: RawClusterSummary[] = [];
  for (let c = 0; c < n; c++) {
    if (!active[c]) continue;
    const memberIndices = members[c]!.slice().sort((x, y) => x - y);
    const memberIds = memberIndices.map((idx) => nodeIds[idx]!);

    let internalWeight = 0;
    let totalStrength = 0;
    let totalItemCount = 0;
    let leadIdx = memberIndices[0]!;

    for (let aIdx = 0; aIdx < memberIndices.length; aIdx++) {
      const u = memberIndices[aIdx]!;
      const uStrength = nodeStrengths[u]!;
      const uItems = itemCounts?.[u] ?? 0;
      totalStrength += uStrength;
      totalItemCount += uItems;

      const leadStrength = nodeStrengths[leadIdx]!;
      const leadItems = itemCounts?.[leadIdx] ?? 0;
      if (
        uStrength > leadStrength + EPSILON ||
        (Math.abs(uStrength - leadStrength) <= EPSILON &&
          (uItems > leadItems ||
            (uItems === leadItems &&
              compareIds(nodeIds[u]!, nodeIds[leadIdx]!) < 0)))
      ) {
        leadIdx = u;
      }

      const wRow = weightMatrix[u];
      if (wRow) {
        for (let bIdx = aIdx + 1; bIdx < memberIndices.length; bIdx++) {
          const v = memberIndices[bIdx]!;
          const w = wRow[v] ?? 0;
          if (Number.isFinite(w) && w > 0) {
            internalWeight += w;
          }
        }
      }
    }

    rawClusters.push({
      memberIndices,
      memberIds,
      lexMinId: minMemberId[c]!,
      leadNodeId: nodeIds[leadIdx]!,
      internalWeight: cleanZero(internalWeight),
      totalStrength: cleanZero(totalStrength),
      totalItemCount,
    });
  }

  rawClusters.sort((cA, cB) => {
    if (cB.memberIndices.length !== cA.memberIndices.length) {
      return cB.memberIndices.length - cA.memberIndices.length;
    }
    if (Math.abs(cB.internalWeight - cA.internalWeight) > EPSILON) {
      return cB.internalWeight - cA.internalWeight;
    }
    if (Math.abs(cB.totalStrength - cA.totalStrength) > EPSILON) {
      return cB.totalStrength - cA.totalStrength;
    }
    if (cB.totalItemCount !== cA.totalItemCount) {
      return cB.totalItemCount - cA.totalItemCount;
    }
    return compareIds(cA.lexMinId, cB.lexMinId);
  });

  const clusterIdByNodeIndex = new Array<number>(n).fill(0);
  const clusterLabelByNodeIndex = new Array<string>(n).fill("");
  const clusterLabels: Record<string, string> = {};
  const clusters: ModularityCluster[] = [];

  for (let idx = 0; idx < rawClusters.length; idx++) {
    const raw = rawClusters[idx]!;
    const clusterId = idx + 1;
    const label = `cluster-${clusterId}`;

    for (const nodeIdx of raw.memberIndices) {
      clusterIdByNodeIndex[nodeIdx] = clusterId;
      clusterLabelByNodeIndex[nodeIdx] = label;
      clusterLabels[nodeIds[nodeIdx]!] = label;
    }

    clusters.push({
      clusterId,
      label,
      size: raw.memberIndices.length,
      leadNodeId: raw.leadNodeId,
      memberIds: raw.memberIds,
      internalWeight: raw.internalWeight,
    });
  }

  const modularity = computeNewmanModularity(
    weightMatrix,
    clusterIdByNodeIndex,
    gamma,
  );

  return {
    modularity,
    clusterIdByNodeIndex,
    clusterLabelByNodeIndex,
    clusterLabels,
    clusters,
  };
}

// ============================================================================
// 1. Bibliographic Coupling Matrix & Modularity Communities
// ============================================================================

/**
 * Computes the Kessler (1963) Bibliographic Coupling network across citing papers,
 * returning 4 similarity weight matrices (raw overlap, Salton cosine, Jaccard,
 * Association Strength), pairwise edge records, and greedy modularity cluster labels.
 */
export function computeBibliographicCoupling(
  papersWithRefs: readonly PaperWithReferences[],
  options?: NetworkCouplingOptions,
): BibliographicCouplingResult {
  const minRawOverlap = Math.max(
    1,
    Math.floor(options?.minRawOverlap ?? 1),
  );
  const clusterWeightMetric: ClusterWeightMetric =
    options?.clusterWeightMetric ?? "associationStrength";
  const resolution = options?.resolution ?? 1.0;
  const caseInsensitiveRefs = options?.caseInsensitiveRefs === true;

  const { papers, distinctRefIds } = normalizeCorpus(
    papersWithRefs,
    caseInsensitiveRefs,
  );
  const n = papers.length;

  const nodeIds = papers.map((p) => p.id);
  const nodeIndexById: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    nodeIndexById[nodeIds[i]!] = i;
  }

  const rawOverlapMatrix = createZeroMatrix(n);
  const saltonCosineMatrix = createZeroMatrix(n);
  const jaccardMatrix = createZeroMatrix(n);
  const associationStrengthMatrix = createZeroMatrix(n);
  const degrees = new Array<number>(n).fill(0);
  const edges: BibliographicCouplingEdge[] = [];

  for (let i = 0; i < n; i++) {
    const paperA = papers[i]!;
    for (let j = i + 1; j < n; j++) {
      const paperB = papers[j]!;
      const sharedReferences = intersectSortedSets(
        paperA.refSet,
        paperB.refSet,
      );
      if (sharedReferences.length < minRawOverlap) {
        continue;
      }

      const weights = computeSimilarityWeights(
        sharedReferences.length,
        paperA.refSet.size,
        paperB.refSet.size,
      );

      rawOverlapMatrix[i]![j] = weights.rawOverlap;
      rawOverlapMatrix[j]![i] = weights.rawOverlap;
      saltonCosineMatrix[i]![j] = weights.saltonCosine;
      saltonCosineMatrix[j]![i] = weights.saltonCosine;
      jaccardMatrix[i]![j] = weights.jaccard;
      jaccardMatrix[j]![i] = weights.jaccard;
      associationStrengthMatrix[i]![j] = weights.associationStrength;
      associationStrengthMatrix[j]![i] = weights.associationStrength;

      degrees[i] = (degrees[i] ?? 0) + 1;
      degrees[j] = (degrees[j] ?? 0) + 1;

      edges.push({
        source: paperA.id,
        target: paperB.id,
        sourceIndex: i,
        targetIndex: j,
        sharedReferences,
        ...weights,
      });
    }
  }

  edges.sort((a, b) => {
    if (b.rawOverlap !== a.rawOverlap) {
      return b.rawOverlap - a.rawOverlap;
    }
    if (Math.abs(b.associationStrength - a.associationStrength) > EPSILON) {
      return b.associationStrength - a.associationStrength;
    }
    if (Math.abs(b.saltonCosine - a.saltonCosine) > EPSILON) {
      return b.saltonCosine - a.saltonCosine;
    }
    if (a.sourceIndex !== b.sourceIndex) {
      return a.sourceIndex - b.sourceIndex;
    }
    return a.targetIndex - b.targetIndex;
  });

  const matrices: NetworkMatrixBundle = {
    rawOverlap: rawOverlapMatrix,
    saltonCosine: saltonCosineMatrix,
    jaccard: jaccardMatrix,
    associationStrength: associationStrengthMatrix,
  };

  const activeMatrix = selectWeightMatrix(matrices, clusterWeightMetric);
  const refCounts = papers.map((p) => p.refSet.size);
  const clustering = runGreedyModularityClustering(
    nodeIds,
    activeMatrix,
    refCounts,
    resolution,
  );

  const nodes: BibliographicCouplingNode[] = papers.map((paper, idx) => {
    const row = activeMatrix[idx]!;
    let totalLinkStrength = 0;
    for (let j = 0; j < n; j++) {
      if (idx !== j) {
        totalLinkStrength += row[j] ?? 0;
      }
    }
    return {
      id: paper.id,
      index: idx,
      ...(paper.title !== undefined ? { title: paper.title } : {}),
      ...(paper.year !== undefined ? { year: paper.year } : {}),
      referenceCount: paper.refSet.size,
      degree: degrees[idx]!,
      totalLinkStrength: cleanZero(totalLinkStrength),
      clusterId: clustering.clusterIdByNodeIndex[idx]!,
      clusterLabel: clustering.clusterLabelByNodeIndex[idx]!,
    };
  });

  return {
    kind: "bibliographic_coupling",
    nodeIds,
    nodeIndexById,
    nodes,
    edges,
    matrices,
    rawOverlapMatrix,
    saltonCosineMatrix,
    jaccardMatrix,
    associationStrengthMatrix,
    clusterLabels: clustering.clusterLabels,
    clusters: clustering.clusters,
    modularity: clustering.modularity,
    clusterWeightMetric,
    totalDistinctReferences: distinctRefIds.length,
  };
}

// ============================================================================
// 2. Co-Citation Network Matrix & Modularity Communities
// ============================================================================

/**
 * Computes the Small (1973) Co-Citation network across cited references from
 * citing papers' bibliographies, returning 4 similarity weight matrices
 * (raw overlap, Salton cosine, Jaccard, Association Strength), pairwise edge
 * records, and greedy modularity cluster labels.
 */
export function computeCoCitationMatrix(
  papersWithRefs: readonly PaperWithReferences[],
  options?: CoCitationOptions,
): CoCitationMatrixResult {
  const minRawOverlap = Math.max(
    1,
    Math.floor(options?.minRawOverlap ?? 1),
  );
  const minCitations = Math.max(
    1,
    Math.floor(options?.minCitations ?? 1),
  );
  const clusterWeightMetric: ClusterWeightMetric =
    options?.clusterWeightMetric ?? "associationStrength";
  const resolution = options?.resolution ?? 1.0;
  const caseInsensitiveRefs = options?.caseInsensitiveRefs === true;

  const { papers, distinctRefIds } = normalizeCorpus(
    papersWithRefs,
    caseInsensitiveRefs,
  );

  const citingPapersByRef = new Map<string, Set<string>>();
  for (const refId of distinctRefIds) {
    citingPapersByRef.set(refId, new Set<string>());
  }
  for (const paper of papers) {
    for (const refId of paper.refSet) {
      citingPapersByRef.get(refId)!.add(paper.id);
    }
  }

  const nodeIds = distinctRefIds.filter(
    (refId) => (citingPapersByRef.get(refId)?.size ?? 0) >= minCitations,
  );
  const m = nodeIds.length;
  const nodeIndexById: Record<string, number> = {};
  for (let u = 0; u < m; u++) {
    nodeIndexById[nodeIds[u]!] = u;
  }

  const rawOverlapMatrix = createZeroMatrix(m);
  const saltonCosineMatrix = createZeroMatrix(m);
  const jaccardMatrix = createZeroMatrix(m);
  const associationStrengthMatrix = createZeroMatrix(m);
  const degrees = new Array<number>(m).fill(0);
  const edges: CoCitationEdge[] = [];

  for (let u = 0; u < m; u++) {
    const refA = nodeIds[u]!;
    const citersA = citingPapersByRef.get(refA)!;

    for (let v = u + 1; v < m; v++) {
      const refB = nodeIds[v]!;
      const citersB = citingPapersByRef.get(refB)!;
      const coCitingPapers = intersectSortedSets(citersA, citersB);
      if (coCitingPapers.length < minRawOverlap) {
        continue;
      }

      const weights = computeSimilarityWeights(
        coCitingPapers.length,
        citersA.size,
        citersB.size,
      );

      rawOverlapMatrix[u]![v] = weights.rawOverlap;
      rawOverlapMatrix[v]![u] = weights.rawOverlap;
      saltonCosineMatrix[u]![v] = weights.saltonCosine;
      saltonCosineMatrix[v]![u] = weights.saltonCosine;
      jaccardMatrix[u]![v] = weights.jaccard;
      jaccardMatrix[v]![u] = weights.jaccard;
      associationStrengthMatrix[u]![v] = weights.associationStrength;
      associationStrengthMatrix[v]![u] = weights.associationStrength;

      degrees[u] = (degrees[u] ?? 0) + 1;
      degrees[v] = (degrees[v] ?? 0) + 1;

      edges.push({
        source: refA,
        target: refB,
        sourceIndex: u,
        targetIndex: v,
        coCitingPapers,
        ...weights,
      });
    }
  }

  edges.sort((a, b) => {
    if (b.rawOverlap !== a.rawOverlap) {
      return b.rawOverlap - a.rawOverlap;
    }
    if (Math.abs(b.associationStrength - a.associationStrength) > EPSILON) {
      return b.associationStrength - a.associationStrength;
    }
    if (Math.abs(b.saltonCosine - a.saltonCosine) > EPSILON) {
      return b.saltonCosine - a.saltonCosine;
    }
    if (a.sourceIndex !== b.sourceIndex) {
      return a.sourceIndex - b.sourceIndex;
    }
    return a.targetIndex - b.targetIndex;
  });

  const matrices: NetworkMatrixBundle = {
    rawOverlap: rawOverlapMatrix,
    saltonCosine: saltonCosineMatrix,
    jaccard: jaccardMatrix,
    associationStrength: associationStrengthMatrix,
  };

  const activeMatrix = selectWeightMatrix(matrices, clusterWeightMetric);
  const citationCounts = nodeIds.map(
    (refId) => citingPapersByRef.get(refId)!.size,
  );
  const clustering = runGreedyModularityClustering(
    nodeIds,
    activeMatrix,
    citationCounts,
    resolution,
  );

  const nodes: CoCitationNode[] = nodeIds.map((refId, idx) => {
    const citers = [...citingPapersByRef.get(refId)!].sort(compareIds);
    const row = activeMatrix[idx]!;
    let totalLinkStrength = 0;
    for (let v = 0; v < m; v++) {
      if (idx !== v) {
        totalLinkStrength += row[v] ?? 0;
      }
    }
    return {
      id: refId,
      index: idx,
      citationCount: citers.length,
      citingPaperIds: citers,
      degree: degrees[idx]!,
      totalLinkStrength: cleanZero(totalLinkStrength),
      clusterId: clustering.clusterIdByNodeIndex[idx]!,
      clusterLabel: clustering.clusterLabelByNodeIndex[idx]!,
    };
  });

  return {
    kind: "co_citation",
    nodeIds,
    nodeIndexById,
    nodes,
    edges,
    matrices,
    rawOverlapMatrix,
    saltonCosineMatrix,
    jaccardMatrix,
    associationStrengthMatrix,
    clusterLabels: clustering.clusterLabels,
    clusters: clustering.clusters,
    modularity: clustering.modularity,
    clusterWeightMetric,
    totalCitingPapers: papers.length,
  };
}
