import { describe, expect, it } from "vitest";
import {
  NISO_CREDIT_ROLES,
  computeOrcidCheckDigit,
  extractOrcidsFromText,
  isValidOrcid,
  matchCreditRole,
  normalizeOrcid,
  parseCreditContributions,
  renderCreditMatrixSvg,
} from "./orcIdCreditMatrix.js";

describe("orcIdCreditMatrix — ORCID ISO 7064 Mod 11-2 & NISO CRediT 14-Role Matrix", () => {
  it("validates official ORCID ISO 7064 Mod 11-2 identifiers including '0', '7', and 'X' check digits", () => {
    expect(computeOrcidCheckDigit("0000-0002-1825-009")).toBe("7");
    expect(computeOrcidCheckDigit("0000-0002-1694-233")).toBe("X");
    expect(computeOrcidCheckDigit("000000015109370")).toBe("0");

    expect(isValidOrcid("0000-0002-1825-0097")).toBe(true);
    expect(isValidOrcid("0000-0002-1694-233X")).toBe(true);
    expect(isValidOrcid("0000-0001-5109-3700")).toBe(true);
    expect(isValidOrcid("000000021694233X")).toBe(true);
    expect(isValidOrcid("https://orcid.org/0000-0002-1694-233X")).toBe(true);
    expect(isValidOrcid("http://sandbox.orcid.org/0000-0002-1825-0097")).toBe(true);
    expect(isValidOrcid("orcid:0000-0001-5109-3700")).toBe(true);

    expect(normalizeOrcid("https://orcid.org/0000-0002-1694-233X")).toBe("0000-0002-1694-233X");
    expect(normalizeOrcid("0000000218250097")).toBe("0000-0002-1825-0097");
  });

  it("rejects single-digit errors, adjacent transpositions, lowercase x, misplaced X, and malformed ORCIDs", () => {
    // Wrong check digit
    expect(isValidOrcid("0000-0002-1825-0098")).toBe(false);
    expect(isValidOrcid("0000-0002-1694-2330")).toBe(false);
    expect(isValidOrcid("0000-0002-1825-009X")).toBe(false);
    // All zeros (expected ISO 7064 check digit for 15 zeros is 1, not 0)
    expect(isValidOrcid("0000-0000-0000-0000")).toBe(false);
    // Adjacent digit transposition: 1825 -> 8125
    expect(isValidOrcid("0000-0002-8125-0097")).toBe(false);
    // Lowercase 'x' and non-terminal 'X'
    expect(isValidOrcid("0000-0002-1694-233x")).toBe(false);
    expect(isValidOrcid("0000-000X-1825-0097")).toBe(false);
    // Wrong hyphenation, length, or foreign URI domain
    expect(isValidOrcid("000-00002-1825-0097")).toBe(false);
    expect(isValidOrcid("0000-0002-1825-009")).toBe(false);
    expect(isValidOrcid("https://doi.org/0000-0002-1825-0097")).toBe(false);
    expect(() => computeOrcidCheckDigit("12345")).toThrow(RangeError);
  });

  it("extracts and separates valid vs invalid ORCIDs from free academic text", () => {
    const paragraph =
      "Correspondence: Alice Zhang (https://orcid.org/0000-0002-1825-0097), " +
      "Bob Smith (orcid:0000-0002-1694-233X), and hallucinated ID 0000-0002-1825-0099.";
    const extracted = extractOrcidsFromText(paragraph);

    expect(extracted.valid).toEqual(["0000-0002-1825-0097", "0000-0002-1694-233X"]);
    expect(extracted.invalid).toEqual(["0000-0002-1825-0099"]);
  });

  it("parses Elsevier/ACS Author-first CRediT statements across all 14 NISO CRediT roles", () => {
    expect(NISO_CREDIT_ROLES).toHaveLength(14);

    const statement = [
      "CRediT authorship contribution statement:",
      "Alice Zhang: Conceptualization, Methodology, Software, Writing – original draft.",
      "Dr. B. K. Smith: Data curation, Formal analysis, Investigation, Validation, Visualization.",
      "Carol Wu: Funding acquisition, Project administration, Resources, Supervision, Writing - review and editing.",
    ].join(" ");

    const res = parseCreditContributions(statement);

    expect(res.authors).toEqual(["Alice Zhang", "Dr. B. K. Smith", "Carol Wu"]);
    expect(res.activeRoles).toHaveLength(14);
    expect(res.matrix).toHaveLength(3);
    expect(res.matrix[0]).toHaveLength(14);
    expect(res.unrecognizedTokens).toEqual([]);

    expect(res.entries[0]?.roles).toEqual([
      "Conceptualization",
      "Methodology",
      "Software",
      "Writing – original draft",
    ]);
    expect(res.entries[1]?.roles).toEqual([
      "Data curation",
      "Formal analysis",
      "Investigation",
      "Validation",
      "Visualization",
    ]);
    expect(res.entries[2]?.roles).toEqual([
      "Funding acquisition",
      "Project administration",
      "Resources",
      "Supervision",
      "Writing – review & editing",
    ]);

    // Every single one of the 14 NISO CRediT roles is covered once across the 3 authors
    for (const role of NISO_CREDIT_ROLES) {
      expect(res.byRole[role]).toHaveLength(1);
    }
  });

  it("parses MDPI comma-delimited Role-first CRediT templates and strips publisher boilerplate", () => {
    const mdpiStatement =
      "Author Contributions: Conceptualization, A.Z. and C.W.; methodology, A.Z. and B.S.; " +
      "investigation, B.S.; writing—original draft preparation, A.Z.; " +
      "writing—review and editing, A.Z., B.S. and C.W.; supervision, C.W.; funding acquisition, A.Z. " +
      "All authors have read and agreed to the published version of the manuscript.";

    const res = parseCreditContributions(mdpiStatement);

    expect(res.authors).toEqual(["A.Z.", "C.W.", "B.S."]);
    expect(res.byRole["Conceptualization"]).toEqual(["A.Z.", "C.W."]);
    expect(res.byRole["Writing – original draft"]).toEqual(["A.Z."]);
    expect(res.byRole["Writing – review & editing"]).toEqual(["A.Z.", "B.S.", "C.W."]);
    expect(res.byRole["Funding acquisition"]).toEqual(["A.Z."]);
    expect(res.byRole["Supervision"]).toEqual(["C.W."]);
  });

  it("handles inline ORCID URIs without colon-splitting corruption and tracks contribution degrees", () => {
    const statement =
      "Alice Zhang (https://orcid.org/0000-0002-1825-0097): Conceptualization (lead), Methodology (equal); " +
      "Bob Smith [orcid:0000-0002-1694-233X]: Methodology (equal), Investigation [supporting]; " +
      "Eve Lin (0000-0002-1825-0090): Validation.";

    const res = parseCreditContributions(statement);

    expect(res.authors).toEqual(["Alice Zhang", "Bob Smith", "Eve Lin"]);
    expect(res.entries[0]?.orcid).toBe("0000-0002-1825-0097");
    expect(res.entries[0]?.invalidOrcid).toBeNull();
    expect(res.entries[0]?.degrees["Conceptualization"]).toBe("lead");
    expect(res.entries[0]?.degrees["Methodology"]).toBe("equal");

    expect(res.entries[1]?.orcid).toBe("0000-0002-1694-233X");
    expect(res.entries[1]?.degrees["Investigation"]).toBe("supporting");

    expect(res.entries[2]?.orcid).toBeNull();
    expect(res.entries[2]?.invalidOrcid).toBe("0000-0002-1825-0090");
  });

  it("supports compound writing syntax, British spellings, Role-first colons, and unrecognized role auditing", () => {
    expect(matchCreditRole("Conceptualisation (Lead)")).toEqual({
      role: "Conceptualization",
      degree: "lead",
    });
    expect(matchCreditRole("Visualisation")).toEqual({
      role: "Visualization",
      degree: "unspecified",
    });

    const statement =
      "Alice Zhang: Conceptualisation, Writing (original draft, review & editing), Glassware washing.";
    const res = parseCreditContributions(statement);

    expect(res.entries[0]?.roles).toEqual([
      "Conceptualization",
      "Writing – original draft",
      "Writing – review & editing",
    ]);
    expect(res.unrecognizedTokens).toEqual(["Glassware washing"]);

    const roleFirstColon = parseCreditContributions(
      "Conceptualization: A.Z. (lead), B.K.S. (supporting). Methodology and Validation: B.K.S.",
    );
    expect(roleFirstColon.authors).toEqual(["A.Z.", "B.K.S."]);
    expect(roleFirstColon.entries[0]?.degrees["Conceptualization"]).toBe("lead");
    expect(roleFirstColon.entries[1]?.roles).toEqual([
      "Conceptualization",
      "Methodology",
      "Validation",
    ]);
    expect(roleFirstColon.entries[1]?.degrees["Conceptualization"]).toBe("supporting");
  });

  it("renders a valid XML-escaped standalone SVG matrix for both parsed results and raw strings", () => {
    const statement =
      "Alice Zhang (0000-0002-1825-0097): Conceptualization (lead), Writing – review & editing; " +
      "Bob Smith: Investigation (supporting), Writing – review & editing.";

    const parsed = parseCreditContributions(statement);
    const svg = renderCreditMatrixSvg(parsed, { title: "Catalysis Study CRediT & ORCID" });

    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("Catalysis Study CRediT &amp; ORCID");
    expect(svg).toContain("Writing – review &amp; editing");
    expect(svg).toContain("Alice Zhang [0000-0002-1825-0097]");
    // Ensure zero unescaped ampersands break XML validity
    expect(svg.replace(/&(?:amp|lt|gt|quot|#39);/g, "")).not.toContain("&");

    const activeCellMatches = svg.match(/data-active="true"/g) ?? [];
    const inactiveCellMatches = svg.match(/data-active="false"/g) ?? [];
    expect(activeCellMatches).toHaveLength(4);
    expect(inactiveCellMatches).toHaveLength(2 * 14 - 4);

    const compactSvg = renderCreditMatrixSvg(statement, { onlyActiveRoles: true });
    const compactCells = compactSvg.match(/class="credit-cell"/g) ?? [];
    expect(compactCells).toHaveLength(2 * 3);
  });

  it("handles empty statements cleanly in both parser and SVG renderer", () => {
    const empty = parseCreditContributions("   ");
    expect(empty.authors).toEqual([]);
    expect(empty.matrix).toEqual([]);
    expect(empty.activeRoles).toEqual([]);
    expect(Object.keys(empty.byRole)).toHaveLength(14);

    const svg = renderCreditMatrixSvg(empty);
    expect(svg).toContain("No author contributions parsed");
    expect(svg).not.toContain("NaN");
  });
});
