import { describe, expect, it } from "vitest";
import {
  computeCasChecksum,
  extractVerifiedCasNumbers,
  isValidCasNumber,
  validateCasNumber,
} from "./casRegistryValidator.js";

describe("casRegistryValidator", () => {
  it("verifies real CAS Registry Numbers across 2-to-7 digit prefix lengths", () => {
    const knownValidCasNumbers = [
      "50-00-0", // Formaldehyde (2-digit prefix, 00 middle, 0 check digit)
      "58-08-2", // Caffeine
      "64-17-5", // Ethanol
      "67-64-1", // Acetone
      "71-43-2", // Benzene
      "108-88-3", // Toluene (3-digit prefix)
      "3375-31-3", // Palladium(II) acetate (4-digit prefix)
      "7732-18-5", // Water
      "10102-43-9", // Nitric oxide (5-digit prefix)
      "123456-78-0", // Valid 6-digit prefix
      "1809249-37-3", // Remdesivir (7-digit prefix)
      "2628280-40-8", // Nirmatrelvir (7-digit prefix)
    ];

    for (const cas of knownValidCasNumbers) {
      expect(isValidCasNumber(cas), `Expected ${cas} to be valid`).toBe(true);
      expect(validateCasNumber(cas).valid).toBe(true);
    }
  });

  it("detects single-digit check errors and adjacent-digit transpositions", () => {
    expect(isValidCasNumber("7732-18-4")).toBe(false);
    expect(isValidCasNumber("7732-81-5")).toBe(false);
    expect(isValidCasNumber("64-71-5")).toBe(false);
    expect(isValidCasNumber("2628280-40-0")).toBe(false);

    const inspected = validateCasNumber("7732-18-4");
    expect(inspected).toEqual({
      valid: false,
      normalized: "7732-18-4",
      prefix: "7732",
      middle: "18",
      actualCheckDigit: 4,
      expectedCheckDigit: 5,
      weightedSum: 105,
      reason: "checksum_mismatch",
    });
  });

  it("enforces exact NNNNNNN-NN-R syntax boundaries in isValidCasNumber", () => {
    // Forbidden leading zero in prefix even when weighted sum matches
    expect(isValidCasNumber("07732-18-5")).toBe(false);
    expect(validateCasNumber("07732-18-5").reason).toBe("leading_zero_prefix");
    expect(isValidCasNumber("00-00-0")).toBe(false);

    // Out-of-range segment lengths
    expect(isValidCasNumber("5-00-5")).toBe(false);
    expect(validateCasNumber("5-00-5").reason).toBe("invalid_prefix_length");
    expect(isValidCasNumber("10000000-00-0")).toBe(false);
    expect(validateCasNumber("10000000-00-0").reason).toBe("invalid_prefix_length");
    expect(isValidCasNumber("7732-8-5")).toBe(false);
    expect(validateCasNumber("7732-8-5").reason).toBe("invalid_middle_length");
    expect(isValidCasNumber("200-578-6")).toBe(false);
    expect(isValidCasNumber("7732-18-05")).toBe(false);
    expect(validateCasNumber("7732-18-05").reason).toBe("invalid_check_digit_length");

    // Non-exact strings (unhyphenated, Unicode en-dash, extra labels/spaces)
    expect(isValidCasNumber("7732185")).toBe(false);
    expect(isValidCasNumber("7732\u201318\u20135")).toBe(false);
    expect(isValidCasNumber(" 7732-18-5 ")).toBe(false);
    expect(isValidCasNumber("CAS 7732-18-5")).toBe(false);
  });

  it("computes deterministic right-to-left modulo-10 weighted sums", () => {
    expect(computeCasChecksum("773218")).toEqual({ weightedSum: 105, checkDigit: 5 });
    expect(computeCasChecksum("5000")).toEqual({ weightedSum: 20, checkDigit: 0 });
    expect(computeCasChecksum("262828040")).toEqual({ weightedSum: 178, checkDigit: 8 });

    expect(computeCasChecksum("0773218")).toBeNull();
    expect(computeCasChecksum("500")).toBeNull();
    expect(computeCasChecksum("1234567890")).toBeNull();
    expect(computeCasChecksum("7732a8")).toBeNull();
  });

  it("extracts and normalizes valid CAS RNs across prose, brackets, slashes, and Unicode hyphens", () => {
    const paragraph =
      "Reactions ran in water/ethanol (7732-18-5/64\u201317\u20135) with Pd(OAc)2 [CAS RN: 3375-31-3] and formaldehyde (CAS No. 50-00-0).";

    const report = extractVerifiedCasNumbers(paragraph);
    expect(report.valid).toEqual(["7732-18-5", "64-17-5", "3375-31-3", "50-00-0"]);
    expect(report.invalid).toEqual([]);
    expect(report.verifiedMatches).toHaveLength(4);

    expect(report.verifiedMatches[1]).toMatchObject({
      cas: "64-17-5",
      raw: "64\u201317\u20135",
      prefix: "64",
      middle: "17",
      checkDigit: 5,
      weightedSum: 45,
      hasCasContext: false,
    });
    expect(report.verifiedMatches[2]?.hasCasContext).toBe(true);
    expect(report.verifiedMatches[3]?.hasCasContext).toBe(true);
  });

  it("separates LLM-hallucinated checksum mismatches from genuinely valid CAS numbers", () => {
    const llmSummary =
      "Benzene (CAS 71-43-2) was mistakenly cited alongside hallucinated lookalikes 71-43-9 and CAS: 123456-78-9, plus acetone (67-64-1).";

    const report = extractVerifiedCasNumbers(llmSummary);
    expect(report.valid).toEqual(["71-43-2", "67-64-1"]);
    expect(report.invalid).toEqual(["71-43-9", "123456-78-9"]);
    expect(report.rejectedCandidates).toEqual([
      expect.objectContaining({
        normalized: "71-43-9",
        reason: "checksum_mismatch",
        expectedCheckDigit: 2,
        actualCheckDigit: 9,
        hasCasContext: false,
      }),
      expect.objectContaining({
        normalized: "123456-78-9",
        reason: "checksum_mismatch",
        expectedCheckDigit: 0,
        actualCheckDigit: 9,
        hasCasContext: true,
      }),
    ]);
  });

  it("flags structural CAS near-misses and explicit CAS-labeled malformed tokens", () => {
    const text = [
      "Zero-padded 07732-18-5",
      "short prefix 5-00-5",
      "overlong prefix 12345678-12-3",
      "3-digit middle 7732-185-5",
      "2-digit check 7732-18-55",
      "truncated CAS: 7732-18",
      "unhyphenated CAS No. 7732185",
    ].join("; ");

    const report = extractVerifiedCasNumbers(text);
    expect(report.valid).toEqual([]);
    expect(
      report.rejectedCandidates.map((item) => ({
        token: item.normalized,
        reason: item.reason,
      })),
    ).toEqual([
      { token: "07732-18-5", reason: "leading_zero_prefix" },
      { token: "5-00-5", reason: "invalid_prefix_length" },
      { token: "12345678-12-3", reason: "invalid_prefix_length" },
      { token: "7732-185-5", reason: "invalid_middle_length" },
      { token: "7732-18-55", reason: "invalid_check_digit_length" },
      { token: "7732-18", reason: "malformed_format" },
      { token: "7732185", reason: "malformed_format" },
    ]);
  });

  it("ignores ISO dates, ORCIDs, DOIs, EC/EINECS numbers, IUPAC locants, catalog IDs, and ranges", () => {
    const academicNoise = [
      "Received 2024-02-29; published 2026-12-17.",
      "Author ORCID: 0000-0002-1825-0097.",
      "DOI: 10.1038/41586-24-5 and 10.1007/978-3-030-12345-6.",
      "Ethanol (EC No. 200-578-6, CAS 64-17-5) reacted with pentan-2-one and 2,4-6-dione or 12-34-5-trione.",
      "Catalog A-1234-56-7, Lot s41586-24-5, Tel 800-555-0199, pp. 15-22, pH 6.5-7.2-8.0.",
    ].join(" ");

    const report = extractVerifiedCasNumbers(academicNoise);
    expect(report.valid).toEqual(["64-17-5"]);
    expect(report.invalid).toEqual([]);
    expect(report.rejectedCandidates).toHaveLength(0);
  });

  it("deduplicates repeated valid and invalid mentions in first-appearance order while keeping all occurrences", () => {
    const repeated =
      "Water (7732-18-5) and bad 7732-18-4, then ethanol (64-17-5), water again (7732\u201118\u20115), and 7732-18-4.";

    const report = extractVerifiedCasNumbers(repeated);
    expect(report.valid).toEqual(["7732-18-5", "64-17-5"]);
    expect(report.invalid).toEqual(["7732-18-4"]);
    expect(report.verifiedMatches).toHaveLength(3);
    expect(report.rejectedCandidates).toHaveLength(2);
    expect(extractVerifiedCasNumbers("")).toEqual({
      valid: [],
      invalid: [],
      verifiedMatches: [],
      rejectedCandidates: [],
    });
  });
});
