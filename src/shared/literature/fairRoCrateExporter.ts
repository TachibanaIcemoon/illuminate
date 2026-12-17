import type {
  CompoundSpectralFingerprint,
  LiteratureVsMeasuredDiagnosis,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "./advancedLookupContracts.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

// ============================================================================
// Pure-TypeScript Synchronous RFC 6234 / FIPS 180-4 SHA-256
// ============================================================================

const UTF8_ENCODER = new TextEncoder();

interface Sha256Constants {
  readonly initialState: Uint32Array;
  readonly roundConstants: Uint32Array;
}

function computeFirst64Primes(): readonly number[] {
  const primes: number[] = [];
  let candidate = 2;
  while (primes.length < 64) {
    let prime = true;
    for (let d = 2; d * d <= candidate; d += 1) {
      if (candidate % d === 0) {
        prime = false;
        break;
      }
    }
    if (prime) {
      primes.push(candidate);
    }
    candidate += candidate === 2 ? 1 : 2;
  }
  return primes;
}

function buildSha256Constants(): Sha256Constants {
  // Per FIPS 180-4 §5.3.3 & §4.2.2:
  // - H0..H7 are the first 32 bits of the fractional parts of sqrt(p_0..p_7)
  // - K0..K63 are the first 32 bits of the fractional parts of cbrt(p_0..p_63)
  const primes = computeFirst64Primes();
  const initialState = new Uint32Array(8);
  const roundConstants = new Uint32Array(64);
  const scale32 = 0x100000000;

  for (let i = 0; i < 8; i += 1) {
    const fracSqrt = Math.sqrt(primes[i]!) % 1;
    initialState[i] = Math.floor(fracSqrt * scale32) >>> 0;
  }
  for (let i = 0; i < 64; i += 1) {
    const fracCbrt = Math.cbrt(primes[i]!) % 1;
    roundConstants[i] = Math.floor(fracCbrt * scale32) >>> 0;
  }

  return { initialState, roundConstants };
}

const SHA256_TABLES = buildSha256Constants();

function formatWordHex32(word: number): string {
  return (word >>> 0).toString(16).padStart(8, "0");
}

/**
 * Computes the lowercase 64-character hexadecimal SHA-256 digest of raw bytes
 * synchronously in pure TypeScript per RFC 6234.
 */
export function sha256HexBytes(bytes: Uint8Array): string {
  const byteLength = bytes.length;
  const paddedByteLength = Math.ceil((byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedByteLength);
  padded.set(bytes, 0);
  padded[byteLength] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLengthHigh = Math.floor(byteLength / 0x20000000) >>> 0;
  const bitLengthLow = (byteLength << 3) >>> 0;
  view.setUint32(paddedByteLength - 8, bitLengthHigh, false);
  view.setUint32(paddedByteLength - 4, bitLengthLow, false);

  const init = SHA256_TABLES.initialState;
  const k = SHA256_TABLES.roundConstants;

  let h0 = init[0]!;
  let h1 = init[1]!;
  let h2 = init[2]!;
  let h3 = init[3]!;
  let h4 = init[4]!;
  let h5 = init[5]!;
  let h6 = init[6]!;
  let h7 = init[7]!;

  const schedule = new Uint32Array(64);

  for (let blockOffset = 0; blockOffset < paddedByteLength; blockOffset += 64) {
    for (let i = 0; i < 16; i += 1) {
      schedule[i] = view.getUint32(blockOffset + i * 4, false);
    }

    for (let i = 16; i < 64; i += 1) {
      const w15 = schedule[i - 15]!;
      const w2 = schedule[i - 2]!;
      const sigma0 =
        (((w15 >>> 7) | (w15 << 25)) ^
          ((w15 >>> 18) | (w15 << 14)) ^
          (w15 >>> 3)) >>>
        0;
      const sigma1 =
        (((w2 >>> 17) | (w2 << 15)) ^
          ((w2 >>> 19) | (w2 << 13)) ^
          (w2 >>> 10)) >>>
        0;
      schedule[i] =
        (schedule[i - 16]! + sigma0 + schedule[i - 7]! + sigma1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let round = 0; round < 64; round += 1) {
      const bigSigma1 =
        (((e >>> 6) | (e << 26)) ^
          ((e >>> 11) | (e << 21)) ^
          ((e >>> 25) | (e << 7))) >>>
        0;
      const choose = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 =
        (h + bigSigma1 + choose + k[round]! + schedule[round]!) >>> 0;

      const bigSigma0 =
        (((a >>> 2) | (a << 30)) ^
          ((a >>> 13) | (a << 19)) ^
          ((a >>> 22) | (a << 10))) >>>
        0;
      const majority = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (bigSigma0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return (
    formatWordHex32(h0) +
    formatWordHex32(h1) +
    formatWordHex32(h2) +
    formatWordHex32(h3) +
    formatWordHex32(h4) +
    formatWordHex32(h5) +
    formatWordHex32(h6) +
    formatWordHex32(h7)
  );
}

/**
 * Self-contained, dependency-free, 100% RFC 6234 compliant UTF-8 SHA-256 hash.
 * Runs synchronously and deterministically in both browser renderer and Node/Electron main process.
 */
export function sha256HexUtf8(content: string): string {
  return sha256HexBytes(UTF8_ENCODER.encode(content));
}

// ============================================================================
// W3C RO-Crate 1.1 & FAIR Provenance Package Contracts
// ============================================================================

export const RO_CRATE_1_1_CONTEXT =
  "https://w3id.org/ro/crate/1.1/context" as const;

export const RO_CRATE_1_1_PROFILE_URI =
  "https://w3id.org/ro/crate/1.1" as const;

export const FAIR_RO_CRATE_PATHS = {
  roCrateMetadata: "ro-crate-metadata.json",
  literatureEvidence: "datapackage-artifacts/literature-evidence.json",
  spectralAndSmiles: "datapackage-artifacts/spectral-and-smiles.json",
  sotaBenchmark: "datapackage-artifacts/sota-benchmark.json",
  sha256Sums: "SHA256SUMS.txt",
  auditSummary: "AUDIT_SUMMARY.md",
} as const;

export interface FairVerifiedCitationInput {
  readonly doi?: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year?: number;
  readonly journal?: string;
  readonly isOpenAccess?: boolean;
  readonly isRetracted?: boolean;
  readonly url?: string;
}

export interface FairOptimalExperimentRunInput {
  readonly runId: string;
  readonly method?: "DoE" | "BO" | "manual" | string;
  readonly label?: string;
  readonly parameters?: Readonly<Record<string, string | number | boolean>>;
  readonly yieldPercent?: number;
  readonly selectivityPercent?: number;
  readonly objectiveValue?: number;
  readonly notes?: string;
}

export interface FairRoCrateProvenanceInput {
  readonly projectId: string;
  readonly projectName: string;
  readonly createdAtIso: string;
  readonly topicQuery: string;
  readonly citations: readonly FairVerifiedCitationInput[];
  readonly reconstructedTables?: readonly ReconstructedPdfTable[];
  readonly recognizedChemicals?: readonly RecognizedChemicalEntity[];
  readonly spectralFingerprints?: readonly CompoundSpectralFingerprint[];
  readonly reactionConditions?: readonly ExtractedReactionConditionRow[];
  readonly sotaBenchmark?: LiteratureVsMeasuredDiagnosis;
  readonly optimalRuns?: readonly FairOptimalExperimentRunInput[];
}

export interface RoCrateIdReference {
  readonly "@id": string;
}

export interface RoCrateGraphEntity {
  readonly "@id": string;
  readonly "@type": string | readonly string[];
  readonly [key: string]: unknown;
}

export interface FairRoCrateJsonLdDocument {
  readonly "@context": typeof RO_CRATE_1_1_CONTEXT;
  readonly "@graph": readonly RoCrateGraphEntity[];
}

export interface FairRoCrateArchiveEntry {
  readonly path: string;
  readonly content: string;
  readonly encodingFormat: string;
  readonly byteLength: number;
  readonly sha256: string;
}

export interface FairRoCrateProvenanceBundle {
  readonly projectId: string;
  readonly projectName: string;
  readonly createdAtIso: string;
  readonly topicQuery: string;
  /** Deterministic Merkle digest over ro-crate-metadata.json + datapackage-artifacts/*.json. */
  readonly rootMerkleSha256: string;
  /** SHA-256 digest of SHA256SUMS.txt covering all 5 packaged artifacts. */
  readonly manifestSha256: string;
  /** Map of relative POSIX archive path -> UTF-8 file text for all 6 generated files. */
  readonly files: Readonly<Record<string, string>>;
  /** Ordered list of all 6 generated archive files with SHA-256 and byte sizes. */
  readonly entries: readonly FairRoCrateArchiveEntry[];
  /** Parsed W3C RO-Crate 1.1 JSON-LD document matching `files["ro-crate-metadata.json"]`. */
  readonly roCrateMetadataJsonLd: FairRoCrateJsonLdDocument;
  readonly sha256SumsText: string;
  readonly auditSummaryMarkdown: string;
}

export interface FairRoCrateIntegrityResult {
  valid: boolean;
  checkedCount: number;
  tamperedFiles: string[];
}

// ============================================================================
// Normalization & Deterministic Serialization Helpers
// ============================================================================

function normalizeText(value: string | undefined, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Strips leading `https://doi.org/`, `http://dx.doi.org/`, or `doi:` prefixes
 * and returns a clean bare DOI (e.g. `10.1021/jacs.4c01234`), or `undefined` if absent.
 */
export function normalizeBareDoi(rawDoi: string | undefined): string | undefined {
  if (!rawDoi) return undefined;
  const stripped = rawDoi
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .trim();
  return stripped.length > 0 ? stripped : undefined;
}

function canonicalizeForJson(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForJson(item));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const ordered: Record<string, unknown> = {};
    // Preserve `@context`, `@graph`, `@id`, `@type` at top of JSON-LD nodes, then deterministic key order
    const priorityKeys = ["@context", "@graph", "@id", "@type"];
    for (const pKey of priorityKeys) {
      if (Object.prototype.hasOwnProperty.call(record, pKey) && record[pKey] !== undefined) {
        ordered[pKey] = canonicalizeForJson(record[pKey]);
      }
    }
    const remainingKeys = Object.keys(record)
      .filter((k) => !priorityKeys.includes(k) && record[k] !== undefined)
      .sort((a, b) => a.localeCompare(b));
    for (const key of remainingKeys) {
      ordered[key] = canonicalizeForJson(record[key]);
    }
    return ordered;
  }
  return value;
}

function deterministicJsonStringify(payload: unknown): string {
  return `${JSON.stringify(canonicalizeForJson(payload), null, 2)}\n`;
}

function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

interface AggregatedChemicalSubstance {
  readonly entityId: string;
  readonly name: string;
  readonly smiles: string;
  readonly molecularFormula?: string;
  readonly roles: readonly string[];
  readonly sources: readonly string[];
}

function collectDeduplicatedChemicals(input: {
  readonly recognizedChemicals: readonly RecognizedChemicalEntity[];
  readonly reconstructedTables: readonly ReconstructedPdfTable[];
  readonly spectralFingerprints: readonly CompoundSpectralFingerprint[];
}): readonly AggregatedChemicalSubstance[] {
  const bySmiles = new Map<
    string,
    {
      name: string;
      smiles: string;
      molecularFormula?: string;
      roles: Set<string>;
      sources: Set<string>;
    }
  >();

  const upsert = (entry: {
    readonly name: string;
    readonly smiles: string;
    readonly molecularFormula?: string;
    readonly role?: string;
    readonly source: string;
  }): void => {
    const cleanSmiles = entry.smiles.trim();
    if (!cleanSmiles) return;
    const cleanName = normalizeText(entry.name, cleanSmiles);
    const existing = bySmiles.get(cleanSmiles);
    if (existing) {
      if (existing.name === existing.smiles && cleanName !== cleanSmiles) {
        existing.name = cleanName;
      }
      if (!existing.molecularFormula && entry.molecularFormula) {
        existing.molecularFormula = entry.molecularFormula.trim();
      }
      if (entry.role) {
        existing.roles.add(entry.role);
      }
      existing.sources.add(entry.source);
    } else {
      const roles = new Set<string>();
      if (entry.role) roles.add(entry.role);
      const sources = new Set<string>([entry.source]);
      bySmiles.set(cleanSmiles, {
        name: cleanName,
        smiles: cleanSmiles,
        molecularFormula: entry.molecularFormula?.trim() || undefined,
        roles,
        sources,
      });
    }
  };

  for (const chem of input.recognizedChemicals) {
    upsert({
      name: chem.canonicalName || chem.rawToken,
      smiles: chem.smiles,
      molecularFormula: chem.molecularFormula,
      role: chem.role,
      source: chem.pageNumber ? `recognized:p.${chem.pageNumber}` : "recognized",
    });
  }

  for (const table of input.reconstructedTables) {
    for (const chem of table.recognizedChemicals) {
      upsert({
        name: chem.canonicalName || chem.rawToken,
        smiles: chem.smiles,
        molecularFormula: chem.molecularFormula,
        role: chem.role,
        source: `table:${table.id}`,
      });
    }
    for (const row of table.reactionEntries) {
      if (row.substrateSmiles) {
        upsert({
          name: row.substrateName ?? row.substrateSmiles,
          smiles: row.substrateSmiles,
          role: "substrate",
          source: `table:${table.id}:${row.entryLabel}`,
        });
      }
      if (row.productSmiles) {
        upsert({
          name: row.productName ?? row.productSmiles,
          smiles: row.productSmiles,
          role: "product",
          source: `table:${table.id}:${row.entryLabel}`,
        });
      }
    }
  }

  for (const fp of input.spectralFingerprints) {
    if (fp.smiles) {
      upsert({
        name: fp.compoundName,
        smiles: fp.smiles,
        role: "characterized-compound",
        source: `spectrum:${fp.id}`,
      });
    }
  }

  const sorted = [...bySmiles.values()].sort((a, b) =>
    a.smiles.localeCompare(b.smiles),
  );

  return sorted.map((item, idx) => ({
    entityId: `#chemical-${idx + 1}-${sha256HexUtf8(item.smiles).slice(0, 12)}`,
    name: item.name,
    smiles: item.smiles,
    ...(item.molecularFormula ? { molecularFormula: item.molecularFormula } : {}),
    roles: [...item.roles].sort((a, b) => a.localeCompare(b)),
    sources: [...item.sources].sort((a, b) => a.localeCompare(b)),
  }));
}

function computePairwiseMerkleRoot(leafDigests: readonly string[]): string {
  if (leafDigests.length === 0) {
    return sha256HexUtf8("");
  }
  let level = [...leafDigests];
  while (level.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      nextLevel.push(sha256HexUtf8(`${left}:${right}`));
    }
    level = nextLevel;
  }
  return level[0]!;
}

// ============================================================================
// FAIR RO-Crate 1.1 Provenance Archive Builder
// ============================================================================

/**
 * Builds a complete, deterministic, self-verifying W3C RO-Crate 1.1 Research Object
 * and SHA-256 reproducibility archive from verified literature, chemical structures,
 * SI spectral fingerprints, extracted conditions, and SOTA benchmark diagnostics.
 */
export function buildFairRoCrateProvenanceBundle(
  input: FairRoCrateProvenanceInput,
): FairRoCrateProvenanceBundle {
  const projectId = normalizeText(input.projectId, "unknown-project");
  const projectName = normalizeText(input.projectName, "Untitled Scientific Project");
  const createdAtIso = normalizeText(input.createdAtIso, "1970-01-01T00:00:00.000Z");
  const topicQuery = normalizeText(input.topicQuery, "unspecified-topic");

  const citations = input.citations ?? [];
  const reconstructedTables = input.reconstructedTables ?? [];
  const recognizedChemicals = input.recognizedChemicals ?? [];
  const spectralFingerprints = input.spectralFingerprints ?? [];
  const reactionConditions = input.reactionConditions ?? [];
  const sotaBenchmark = input.sotaBenchmark;
  const optimalRuns = input.optimalRuns ?? [];

  // Normalize citations & assign deterministic ScholarlyArticle JSON-LD @id URIs
  const normalizedCitations: Array<{
    readonly articleId: string;
    readonly bareDoi?: string;
    readonly title: string;
    readonly authors: readonly string[];
    readonly year?: number;
    readonly journal?: string;
    readonly isOpenAccess: boolean;
    readonly isRetracted: boolean;
    readonly url?: string;
  }> = [];

  const seenArticleIds = new Set<string>();
  citations.forEach((cit, idx) => {
    const bareDoi = normalizeBareDoi(cit.doi);
    const articleId = bareDoi
      ? `https://doi.org/${bareDoi}`
      : `#scholarly-article-${idx + 1}-${sha256HexUtf8(cit.title).slice(0, 12)}`;
    if (seenArticleIds.has(articleId)) {
      return;
    }
    seenArticleIds.add(articleId);
    normalizedCitations.push({
      articleId,
      ...(bareDoi ? { bareDoi } : {}),
      title: normalizeText(cit.title, `Untitled Citation #${idx + 1}`),
      authors: cit.authors.map((a) => a.trim()).filter(Boolean),
      ...(cit.year !== undefined ? { year: cit.year } : {}),
      ...(cit.journal ? { journal: cit.journal.trim() } : {}),
      isOpenAccess: Boolean(cit.isOpenAccess),
      isRetracted: Boolean(cit.isRetracted),
      ...(cit.url ? { url: cit.url.trim() } : {}),
    });
  });

  const chemicalSubstances = collectDeduplicatedChemicals({
    recognizedChemicals,
    reconstructedTables,
    spectralFingerprints,
  });

  const doiVerifiedCount = normalizedCitations.filter((c) => Boolean(c.bareDoi)).length;
  const openAccessCount = normalizedCitations.filter((c) => c.isOpenAccess).length;
  const retractedCount = normalizedCitations.filter((c) => c.isRetracted).length;

  // 1. Artifact: datapackage-artifacts/literature-evidence.json
  const literatureEvidenceContent = deterministicJsonStringify({
    schemaVersion: "1.0.0",
    artifactType: "literature-evidence",
    projectId,
    projectName,
    createdAtIso,
    topicQuery,
    summary: {
      totalCitations: normalizedCitations.length,
      doiVerifiedCount,
      openAccessCount,
      retractedCount,
      reconstructedTableCount: reconstructedTables.length,
      reactionConditionCount: reactionConditions.length,
    },
    citations: normalizedCitations.map((c) => ({
      id: c.articleId,
      doi: c.bareDoi ?? null,
      title: c.title,
      authors: c.authors,
      year: c.year ?? null,
      journal: c.journal ?? null,
      isOpenAccess: c.isOpenAccess,
      isRetracted: c.isRetracted,
      url: c.url ?? (c.bareDoi ? `https://doi.org/${c.bareDoi}` : null),
    })),
    reconstructedTables,
    reactionConditions,
  });
  const literatureEvidenceSha256 = sha256HexUtf8(literatureEvidenceContent);
  const literatureEvidenceBytes = utf8ByteLength(literatureEvidenceContent);

  // 2. Artifact: datapackage-artifacts/spectral-and-smiles.json
  const tableRecognizedEntities = reconstructedTables.flatMap(
    (t) => t.recognizedChemicals,
  );
  const spectralAndSmilesContent = deterministicJsonStringify({
    schemaVersion: "1.0.0",
    artifactType: "spectral-and-smiles",
    projectId,
    createdAtIso,
    summary: {
      uniqueChemicalSubstanceCount: chemicalSubstances.length,
      recognizedEntityCount:
        recognizedChemicals.length + tableRecognizedEntities.length,
      spectralFingerprintCount: spectralFingerprints.length,
    },
    chemicalSubstances,
    recognizedChemicals: [...recognizedChemicals, ...tableRecognizedEntities],
    spectralFingerprints,
  });
  const spectralAndSmilesSha256 = sha256HexUtf8(spectralAndSmilesContent);
  const spectralAndSmilesBytes = utf8ByteLength(spectralAndSmilesContent);

  // 3. Artifact: datapackage-artifacts/sota-benchmark.json
  const sotaBenchmarkContent = deterministicJsonStringify({
    schemaVersion: "1.0.0",
    artifactType: "sota-benchmark",
    projectId,
    createdAtIso,
    topicQuery,
    summary: {
      diagnosisStatus: sotaBenchmark?.status ?? "no_measured_data",
      literatureBestYield: sotaBenchmark?.literatureBestYield ?? null,
      measuredBestYield: sotaBenchmark?.measuredBestYield ?? null,
      yieldDeltaPercent: sotaBenchmark?.yieldDeltaPercent ?? null,
      literaturePointCount: sotaBenchmark?.literaturePoints.length ?? 0,
      measuredPointCount: sotaBenchmark?.measuredPoints.length ?? 0,
      optimalRunCount: optimalRuns.length,
    },
    diagnosis: sotaBenchmark ?? null,
    optimalRuns,
  });
  const sotaBenchmarkSha256 = sha256HexUtf8(sotaBenchmarkContent);
  const sotaBenchmarkBytes = utf8ByteLength(sotaBenchmarkContent);

  // 4. W3C RO-Crate 1.1 JSON-LD: ro-crate-metadata.json
  const dataFileDescriptors: ReadonlyArray<{
    readonly path: string;
    readonly name: string;
    readonly description: string;
    readonly encodingFormat: string;
    readonly byteLength: number;
    readonly sha256: string;
  }> = [
    {
      path: FAIR_RO_CRATE_PATHS.literatureEvidence,
      name: "Verified Literature Evidence, Tables & Reaction Conditions",
      description:
        "Deduplicated DOI-verified citations, native PDF reconstructed tables, and grounded reaction condition rows.",
      encodingFormat: "application/json",
      byteLength: literatureEvidenceBytes,
      sha256: literatureEvidenceSha256,
    },
    {
      path: FAIR_RO_CRATE_PATHS.spectralAndSmiles,
      name: "Chemical SMILES Entities & SI Spectral Fingerprints",
      description:
        "Canonicalized ChemicalSubstance SMILES catalog and extracted 1H/13C NMR, HRMS, IR, and HPLC fingerprints.",
      encodingFormat: "application/json",
      byteLength: spectralAndSmilesBytes,
      sha256: spectralAndSmilesSha256,
    },
    {
      path: FAIR_RO_CRATE_PATHS.sotaBenchmark,
      name: "Measured vs Literature SOTA Benchmark & DoE/BO Optimal Runs",
      description:
        "Quantitative yield/selectivity diagnosis against literature SOTA benchmarks and optimal experimental runs.",
      encodingFormat: "application/json",
      byteLength: sotaBenchmarkBytes,
      sha256: sotaBenchmarkSha256,
    },
  ];

  const metadataDescriptorNode: RoCrateGraphEntity = {
    "@id": FAIR_RO_CRATE_PATHS.roCrateMetadata,
    "@type": "CreativeWork",
    about: { "@id": "./" },
    conformsTo: { "@id": RO_CRATE_1_1_PROFILE_URI },
    encodingFormat: "application/ld+json",
  };

  const rootDatasetNode: RoCrateGraphEntity = {
    "@id": "./",
    "@type": "Dataset",
    citation: normalizedCitations.map(
      (c): RoCrateIdReference => ({ "@id": c.articleId }),
    ),
    datePublished: createdAtIso,
    description: `FAIR W3C RO-Crate 1.1 scientific provenance and reproducibility bundle for project "${projectName}" (topic: "${topicQuery}").`,
    hasPart: dataFileDescriptors.map(
      (f): RoCrateIdReference => ({ "@id": f.path }),
    ),
    identifier: projectId,
    keywords: topicQuery,
    license: { "@id": "https://spdx.org/licenses/CC-BY-4.0.html" },
    mentions: chemicalSubstances.map(
      (chem): RoCrateIdReference => ({ "@id": chem.entityId }),
    ),
    name: projectName,
  };

  const fileGraphNodes: readonly RoCrateGraphEntity[] = dataFileDescriptors.map(
    (fileDesc) => ({
      "@id": fileDesc.path,
      "@type": "File",
      contentSize: String(fileDesc.byteLength),
      dateModified: createdAtIso,
      description: fileDesc.description,
      encodingFormat: fileDesc.encodingFormat,
      name: fileDesc.name,
      sha256: fileDesc.sha256,
    }),
  );

  const scholarlyArticleNodes: readonly RoCrateGraphEntity[] =
    normalizedCitations.map((cit) => ({
      "@id": cit.articleId,
      "@type": "ScholarlyArticle",
      author: cit.authors,
      creativeWorkStatus: cit.isRetracted ? "Retracted" : "Published",
      ...(cit.year !== undefined ? { datePublished: String(cit.year) } : {}),
      ...(cit.bareDoi ? { identifier: `doi:${cit.bareDoi}` } : {}),
      isAccessibleForFree: cit.isOpenAccess,
      isRetracted: cit.isRetracted,
      ...(cit.journal ? { journalName: cit.journal } : {}),
      name: cit.title,
      ...(cit.url ? { url: cit.url } : {}),
    }));

  const chemicalSubstanceNodes: readonly RoCrateGraphEntity[] =
    chemicalSubstances.map((chem) => ({
      "@id": chem.entityId,
      "@type": "ChemicalSubstance",
      ...(chem.roles.length > 0 ? { chemicalRole: chem.roles } : {}),
      ...(chem.molecularFormula
        ? { molecularFormula: chem.molecularFormula }
        : {}),
      name: chem.name,
      smiles: chem.smiles,
    }));

  const roCrateMetadataJsonLd: FairRoCrateJsonLdDocument = {
    "@context": RO_CRATE_1_1_CONTEXT,
    "@graph": [
      metadataDescriptorNode,
      rootDatasetNode,
      ...fileGraphNodes,
      ...scholarlyArticleNodes,
      ...chemicalSubstanceNodes,
    ],
  };

  const roCrateMetadataContent = deterministicJsonStringify(
    roCrateMetadataJsonLd,
  );
  const roCrateMetadataSha256 = sha256HexUtf8(roCrateMetadataContent);
  const roCrateMetadataBytes = utf8ByteLength(roCrateMetadataContent);

  // Compute deterministic Merkle root over the 4 core structured artifacts
  const merkleLeaves = [
    `${FAIR_RO_CRATE_PATHS.roCrateMetadata}:${roCrateMetadataSha256}`,
    `${FAIR_RO_CRATE_PATHS.literatureEvidence}:${literatureEvidenceSha256}`,
    `${FAIR_RO_CRATE_PATHS.spectralAndSmiles}:${spectralAndSmilesSha256}`,
    `${FAIR_RO_CRATE_PATHS.sotaBenchmark}:${sotaBenchmarkSha256}`,
  ].map((leaf) => sha256HexUtf8(leaf));
  const rootMerkleSha256 = computePairwiseMerkleRoot(merkleLeaves);

  // 5. Human-readable Provenance & Reproducibility Certificate: AUDIT_SUMMARY.md
  const auditLines: string[] = [
    `# FAIR Research Object & Reproducibility Audit Certificate`,
    ``,
    `- **Standard Profile**: W3C RO-Crate 1.1 (\`${RO_CRATE_1_1_PROFILE_URI}\`)`,
    `- **Project ID**: \`${projectId}\``,
    `- **Project Name**: ${projectName}`,
    `- **Research Topic Query**: ${topicQuery}`,
    `- **Created At (ISO-8601)**: \`${createdAtIso}\``,
    `- **Root Bundle Merkle SHA-256 Digest**: \`${rootMerkleSha256}\``,
    ``,
    `## 1. Evidence & Provenance Inventory`,
    ``,
    `| Dimension | Count | Integrity Note |`,
    `| --- | ---: | --- |`,
    `| Verified Citations | ${normalizedCitations.length} | ${doiVerifiedCount} with DOI, ${openAccessCount} Open Access, ${retractedCount} Retracted |`,
    `| Reconstructed PDF Tables | ${reconstructedTables.length} | Coordinate-clustered native tables |`,
    `| Chemical Substances (SMILES) | ${chemicalSubstances.length} | Deduplicated canonical SMILES entities |`,
    `| SI Spectral Fingerprints | ${spectralFingerprints.length} | 1H/13C NMR, HRMS, IR & HPLC retention blocks |`,
    `| Extracted Reaction Conditions | ${reactionConditions.length} | Text-grounded condition rows |`,
    `| Optimal DoE / BO Runs | ${optimalRuns.length} | Experimental optimization records |`,
    ``,
  ];

  if (retractedCount > 0) {
    auditLines.push(
      `> [!WARNING]`,
      `> **Retraction Alert**: ${retractedCount} cited literature record(s) carry an active retraction flag. Review \`${FAIR_RO_CRATE_PATHS.literatureEvidence}\` prior to manuscript submission.`,
      ``,
    );
  }

  auditLines.push(`## 2. SOTA vs Measured Benchmark Diagnosis`, ``);
  if (sotaBenchmark) {
    auditLines.push(
      `- **Topic**: ${sotaBenchmark.topicTitle}`,
      `- **Diagnosis Status**: \`${sotaBenchmark.status}\``,
      `- **Literature Best Yield**: ${sotaBenchmark.literatureBestYield}% (${sotaBenchmark.literatureBestRef})`,
      `- **Measured Best Yield**: ${
        sotaBenchmark.measuredBestYield !== undefined
          ? `${sotaBenchmark.measuredBestYield}% (${sotaBenchmark.measuredBestRunId ?? "measured"})`
          : "N/A"
      }`,
      `- **Yield Delta vs SOTA**: ${
        sotaBenchmark.yieldDeltaPercent !== undefined
          ? `${sotaBenchmark.yieldDeltaPercent >= 0 ? "+" : ""}${sotaBenchmark.yieldDeltaPercent}%`
          : "N/A"
      }`,
      ``,
    );
  } else {
    auditLines.push(
      `- No measured vs SOTA benchmark comparison attached to this bundle.`,
      ``,
    );
  }

  auditLines.push(
    `## 3. Cryptographic Artifact Digests (RFC 6234 SHA-256)`,
    ``,
    `| Relative Path | Bytes | SHA-256 Digest |`,
    `| --- | ---: | --- |`,
    `| \`${FAIR_RO_CRATE_PATHS.roCrateMetadata}\` | ${roCrateMetadataBytes} | \`${roCrateMetadataSha256}\` |`,
    `| \`${FAIR_RO_CRATE_PATHS.literatureEvidence}\` | ${literatureEvidenceBytes} | \`${literatureEvidenceSha256}\` |`,
    `| \`${FAIR_RO_CRATE_PATHS.spectralAndSmiles}\` | ${spectralAndSmilesBytes} | \`${spectralAndSmilesSha256}\` |`,
    `| \`${FAIR_RO_CRATE_PATHS.sotaBenchmark}\` | ${sotaBenchmarkBytes} | \`${sotaBenchmarkSha256}\` |`,
    ``,
    `## 4. Offline Verification Command`,
    ``,
    "```bash",
    `sha256sum -c ${FAIR_RO_CRATE_PATHS.sha256Sums}`,
    "```",
    ``,
  );

  const auditSummaryMarkdown = auditLines.join("\n");
  const auditSummarySha256 = sha256HexUtf8(auditSummaryMarkdown);
  const auditSummaryBytes = utf8ByteLength(auditSummaryMarkdown);

  // 6. Standard sha256sum -c compatible manifest: SHA256SUMS.txt
  const checksumTargets: ReadonlyArray<{
    readonly path: string;
    readonly sha256: string;
    readonly content: string;
    readonly encodingFormat: string;
    readonly byteLength: number;
  }> = [
    {
      path: FAIR_RO_CRATE_PATHS.roCrateMetadata,
      sha256: roCrateMetadataSha256,
      content: roCrateMetadataContent,
      encodingFormat: "application/ld+json",
      byteLength: roCrateMetadataBytes,
    },
    {
      path: FAIR_RO_CRATE_PATHS.literatureEvidence,
      sha256: literatureEvidenceSha256,
      content: literatureEvidenceContent,
      encodingFormat: "application/json",
      byteLength: literatureEvidenceBytes,
    },
    {
      path: FAIR_RO_CRATE_PATHS.spectralAndSmiles,
      sha256: spectralAndSmilesSha256,
      content: spectralAndSmilesContent,
      encodingFormat: "application/json",
      byteLength: spectralAndSmilesBytes,
    },
    {
      path: FAIR_RO_CRATE_PATHS.sotaBenchmark,
      sha256: sotaBenchmarkSha256,
      content: sotaBenchmarkContent,
      encodingFormat: "application/json",
      byteLength: sotaBenchmarkBytes,
    },
    {
      path: FAIR_RO_CRATE_PATHS.auditSummary,
      sha256: auditSummarySha256,
      content: auditSummaryMarkdown,
      encodingFormat: "text/markdown",
      byteLength: auditSummaryBytes,
    },
  ];

  // GNU coreutils `sha256sum -c` text mode format: `<64-hex-hash>  <relative-path>\n`
  const sha256SumsText = `${checksumTargets
    .map((entry) => `${entry.sha256}  ${entry.path}`)
    .join("\n")}\n`;
  const manifestSha256 = sha256HexUtf8(sha256SumsText);
  const sha256SumsBytes = utf8ByteLength(sha256SumsText);

  const entries: readonly FairRoCrateArchiveEntry[] = [
    ...checksumTargets.map((item) => ({
      path: item.path,
      content: item.content,
      encodingFormat: item.encodingFormat,
      byteLength: item.byteLength,
      sha256: item.sha256,
    })),
    {
      path: FAIR_RO_CRATE_PATHS.sha256Sums,
      content: sha256SumsText,
      encodingFormat: "text/plain",
      byteLength: sha256SumsBytes,
      sha256: manifestSha256,
    },
  ];

  const files: Record<string, string> = {};
  for (const entry of entries) {
    files[entry.path] = entry.content;
  }

  return {
    projectId,
    projectName,
    createdAtIso,
    topicQuery,
    rootMerkleSha256,
    manifestSha256,
    files,
    entries,
    roCrateMetadataJsonLd,
    sha256SumsText,
    auditSummaryMarkdown,
  };
}

// ============================================================================
// Bundle Integrity & Tamper Detection Verifier
// ============================================================================

const SHA256_SUM_LINE_RE = /^([0-9a-fA-F]{64}) {2}(.+)$/;

/**
 * Recomputes every file's UTF-8 SHA-256 digest against `SHA256SUMS.txt`
 * (and cross-checks embedded `File.sha256` descriptors inside `ro-crate-metadata.json`)
 * to detect 1-byte tampering, missing artifacts, unlisted injected files, or manifest corruption.
 */
export function verifyFairRoCrateBundleIntegrity(bundle: {
  readonly files: Readonly<Record<string, string>>;
}): FairRoCrateIntegrityResult {
  const files = bundle?.files ?? {};
  const tamperedSet = new Set<string>();

  const rawManifest = files[FAIR_RO_CRATE_PATHS.sha256Sums];
  if (typeof rawManifest !== "string" || rawManifest.trim().length === 0) {
    return {
      valid: false,
      checkedCount: 0,
      tamperedFiles: [FAIR_RO_CRATE_PATHS.sha256Sums],
    };
  }

  const lines = rawManifest
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return {
      valid: false,
      checkedCount: 0,
      tamperedFiles: [FAIR_RO_CRATE_PATHS.sha256Sums],
    };
  }

  const expectedByPath = new Map<string, string>();
  for (const line of lines) {
    const match = SHA256_SUM_LINE_RE.exec(line);
    if (!match) {
      tamperedSet.add(FAIR_RO_CRATE_PATHS.sha256Sums);
      continue;
    }
    const expectedHash = match[1]!.toLowerCase();
    const relPath = match[2]!.trim();
    if (!relPath || expectedByPath.has(relPath)) {
      tamperedSet.add(FAIR_RO_CRATE_PATHS.sha256Sums);
      continue;
    }
    expectedByPath.set(relPath, expectedHash);
  }

  let checkedCount = 0;
  for (const [relPath, expectedHash] of expectedByPath.entries()) {
    const fileContent = files[relPath];
    checkedCount += 1;
    if (typeof fileContent !== "string") {
      tamperedSet.add(relPath);
      continue;
    }
    const actualHash = sha256HexUtf8(fileContent);
    if (actualHash !== expectedHash) {
      tamperedSet.add(relPath);
    }
  }

  // Flag any unexpected extra files in `bundle.files` not covered by SHA256SUMS.txt
  for (const existingPath of Object.keys(files)) {
    if (existingPath === FAIR_RO_CRATE_PATHS.sha256Sums) continue;
    if (!expectedByPath.has(existingPath)) {
      tamperedSet.add(existingPath);
    }
  }

  // Also verify RO-Crate JSON-LD embedded File.sha256 consistency when metadata is intact
  const roCrateRaw = files[FAIR_RO_CRATE_PATHS.roCrateMetadata];
  if (
    typeof roCrateRaw === "string" &&
    !tamperedSet.has(FAIR_RO_CRATE_PATHS.roCrateMetadata)
  ) {
    try {
      const parsed = JSON.parse(roCrateRaw) as {
        readonly "@graph"?: ReadonlyArray<Record<string, unknown>>;
      };
      if (Array.isArray(parsed["@graph"])) {
        for (const node of parsed["@graph"]) {
          if (
            node &&
            node["@type"] === "File" &&
            typeof node["@id"] === "string" &&
            typeof node.sha256 === "string"
          ) {
            const targetPath = node["@id"];
            const targetContent = files[targetPath];
            if (
              typeof targetContent !== "string" ||
              sha256HexUtf8(targetContent) !== node.sha256.toLowerCase()
            ) {
              tamperedSet.add(targetPath);
            }
          }
        }
      } else {
        tamperedSet.add(FAIR_RO_CRATE_PATHS.roCrateMetadata);
      }
    } catch {
      tamperedSet.add(FAIR_RO_CRATE_PATHS.roCrateMetadata);
    }
  }

  const tamperedFiles = [...tamperedSet].sort((a, b) => a.localeCompare(b));
  return {
    valid: tamperedFiles.length === 0 && checkedCount > 0,
    checkedCount,
    tamperedFiles,
  };
}
