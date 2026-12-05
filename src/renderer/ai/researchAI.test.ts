import { describe, expect, it } from "vitest";
import { buildResearchEvidence, buildResearchReferences } from "./researchAI";

describe("research source attribution", () => {
  const sources = [
    { title: "Molecular transport", abstract: "Measured diffusion", year: 2024, url: "https://example.org/paper" },
    { title: "Missing abstract", url: "javascript:alert(1)" },
  ];
  it("keeps evidence numbered and marks missing metadata", () => {
    expect(buildResearchEvidence(sources)).toContain("[1] Molecular transport (2024)\nMeasured diffusion");
    expect(buildResearchEvidence(sources)).toContain("[2] Missing abstract (年份未知)\n无摘要");
  });
  it("links only valid source URLs while retaining source titles", () => {
    expect(buildResearchReferences(sources)).toBe("1. [Molecular transport](https://example.org/paper)\n2. Missing abstract");
  });
});
