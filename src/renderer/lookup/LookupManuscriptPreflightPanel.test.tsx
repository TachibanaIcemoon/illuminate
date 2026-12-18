import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setBlindReviewState } from "../../shared/anonymize";
import {
  extractFundingGrants,
  normalizeGrantId,
  redactFundingAndIdentityLeaks,
} from "../../shared/literature/intel/fundingGrantAuditor";
import {
  NISO_CREDIT_ROLES,
  computeOrcidCheckDigit,
  isValidOrcid,
  parseCreditContributions,
} from "../../shared/literature/intel/orcIdCreditMatrix";
import {
  auditManuscriptCrossRefs,
  extractCompoundMentions,
} from "../../shared/scientific-engines/bio-manuscript/manuscriptCrossRefAuditor";
import {
  CROSSREF_PRESETS,
  FUNDING_PRESETS,
  LookupManuscriptPreflightPanel,
  diagnoseOrcidCandidate,
  evaluateManuscriptPreflightSummary,
} from "./LookupManuscriptPreflightPanel";

describe("LookupManuscriptPreflightPanel SSR & Underlying Pre-Flight Engines", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders Sub-Tab 1 (Cross-Ref Auditor) clean manuscript preset with zero issues, compound sequence 1a..2a, Liquid Glass border, and zero <kbd> tags", () => {
    const html = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "crossref",
        initialManuscriptText: CROSSREF_PRESETS[0]!.text,
      }),
    );

    expect(html).toContain('data-testid="lookup-manuscript-preflight-panel"');
    expect(html).toContain("rgba(37, 99, 235, 0.16)");
    expect(html).toContain('data-testid="preflight-tab-crossref"');
    expect(html).toContain('data-testid="preflight-tab-funding"');
    expect(html).toContain('data-testid="preflight-tab-credit"');
    expect(html).toContain('data-testid="preflight-pane-crossref"');
    expect(html).toContain('data-testid="crossref-zero-issues-banner"');
    expect(html).toContain("交叉编号 ✓");
    expect(html).toContain("1a, 1b, 2a");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("2. detects skipped figures, out-of-order first mentions, uncited captions, and skipped compound derivatives (1b & series 2) in Sub-Tab 1", () => {
    const flawedText = CROSSREF_PRESETS[1]!.text;
    const report = auditManuscriptCrossRefs(flawedText);
    const compounds = extractCompoundMentions(flawedText);

    expect(report.isValid).toBe(false);
    expect(compounds.map((c) => c.label)).toEqual(["1a", "1c", "3a"]);
    expect(report.categories.figure.skippedLabels).toContain("3");
    expect(report.categories.figure.outOfOrderLabels).toContain("2");
    expect(report.categories.table.uncitedCaptionLabels).toContain("2");
    expect(report.categories.compound.skippedLabels).toEqual(
      expect.arrayContaining(["2", "1b"]),
    );

    const html = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "crossref",
        initialManuscriptText: flawedText,
      }),
    );

    expect(html).toContain('data-testid="crossref-issues-list"');
    expect(html).toContain('data-issue-type="skipped_number"');
    expect(html).toContain('data-issue-type="out_of_order_mention"');
    expect(html).toContain('data-issue-type="uncited_caption"');
    expect(html).toContain("编号跳号");
    expect(html).toContain("首引乱序");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("3. audits LaTeX \\ref, \\eqref, and \\textbf{1a}--\\textbf{1c} ranges and flags unresolved \\ref keys", () => {
    const cleanLatex = CROSSREF_PRESETS[2]!.text;
    const cleanReport = auditManuscriptCrossRefs(cleanLatex);
    expect(cleanReport.detectedFormat).toBe("latex");
    expect(cleanReport.isValid).toBe(true);
    expect(cleanReport.categories.compound.distinctMentionedLabels).toEqual([
      "1a",
      "1b",
      "1c",
      "2a",
    ]);

    const brokenLatex = `${cleanLatex}\nSee missing Fig.~\\ref{fig:nonexistent}.`;
    const brokenReport = auditManuscriptCrossRefs(brokenLatex);
    expect(brokenReport.isValid).toBe(false);
    expect(
      brokenReport.issues.some((i) => i.type === "unresolved_latex_ref"),
    ).toBe(true);
  });

  it("4. renders Sub-Tab 2 (Funding Grant Extractor & Double-Blind Redactor) across NSFC/MOST/NSF/NIH/DOE/ERC/DFG/JSPS and previews [REDACTED-*] placeholders", () => {
    const multiGrantText = [
      FUNDING_PRESETS[0]!.text,
      "Additional support from U.S. Department of Energy Office of Science under Contract DE-SC0012345.",
    ].join("\n");

    const audit = extractFundingGrants(multiGrantText);
    expect(audit.agenciesDetected).toEqual(
      expect.arrayContaining([
        "NSFC",
        "MOST",
        "NSF",
        "NIH",
        "ERC",
        "DFG",
        "JSPS",
        "DOE",
      ]),
    );
    expect(audit.blindReviewAudit.isDoubleBlindSafe).toBe(false);
    expect(audit.blindReviewAudit.leakSeverity).toBe("critical");
    expect(normalizeGrantId("NSF", "che 2102405")).toBe("CHE-2102405");

    const redacted = redactFundingAndIdentityLeaks(multiGrantText);
    expect(redacted).toContain("[REDACTED-GRANT]");
    expect(redacted).toContain("[REDACTED-CONTACT]");
    expect(redacted).toContain("[REDACTED-ID]");
    expect(redacted).not.toContain("22173018");
    expect(redacted).not.toContain("alice.zhang@fudan.edu.cn");

    const html = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "funding",
        initialFundingText: multiGrantText,
      }),
    );

    expect(html).toContain('data-testid="preflight-pane-funding"');
    expect(html).toContain('data-testid="funding-extracted-grants-table"');
    expect(html).toContain('data-testid="funding-redacted-preview"');
    expect(html).toContain("[REDACTED-GRANT]");
    expect(html).toContain("[REDACTED-CONTACT]");
    expect(html).toContain("Chemical Sciences");
    expect(html).toContain("DE-SC0012345");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("5. renders Sub-Tab 3 (ORCID Checksum Verifier & NISO 14-Role CRediT Matrix SVG) strictly via <img src='data:image/svg+xml;charset=utf-8,...' />", () => {
    const html = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "credit",
        initialOrcidProbe: "0000-0002-1694-233X",
      }),
    );

    expect(html).toContain('data-testid="preflight-pane-credit"');
    expect(html).toContain('data-testid="orcid-probe-verdict-badge"');
    expect(html).toContain("ISO-7064 校验通过");
    expect(html).toContain('data-testid="credit-invalid-orcid-badge"');
    expect(html).toContain("0000-0002-1825-0098");
    expect(html).toContain("应为 7");

    // Verify safe SVG rendering via <img src="data:image/svg+xml;charset=utf-8,..." />
    expect(html).toContain('data-testid="preflight-credit-matrix-svg-img"');
    const imgSrcMatch =
      /data-testid="preflight-credit-matrix-svg-img"\s+src="(data:image\/svg\+xml;charset=utf-8,[^"]+)"/.exec(
        html,
      );
    expect(imgSrcMatch).not.toBeNull();
    const encodedPayload = imgSrcMatch![1]!.replace(
      "data:image/svg+xml;charset=utf-8,",
      "",
    );
    const decodedSvg = decodeURIComponent(encodedPayload);
    expect(decodedSvg).toContain("<svg");
    expect(decodedSvg).toContain('class="credit-cell"');
    expect(decodedSvg).toContain("NISO CRediT Author Contribution Matrix");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("6. verifies ISO/IEC 7064 (MOD 11-2) check digits (numeric & X) and parses all 14 NISO CRediT roles accurately", () => {
    expect(NISO_CREDIT_ROLES).toHaveLength(14);
    expect(computeOrcidCheckDigit("000000021825009")).toBe("7");
    expect(computeOrcidCheckDigit("0000-0002-1694-233")).toBe("X");
    expect(isValidOrcid("https://orcid.org/0000-0002-1694-233X")).toBe(true);
    expect(isValidOrcid("0000-0002-1825-0098")).toBe(false);

    const badDiag = diagnoseOrcidCandidate("0000-0002-1825-0098");
    expect(badDiag.isValid).toBe(false);
    expect(badDiag.actualCheckChar).toBe("8");
    expect(badDiag.expectedCheckChar).toBe("7");
    expect(badDiag.suggestedCanonicalOrcid).toBe("0000-0002-1825-0097");

    const base15Diag = diagnoseOrcidCandidate("0000-0002-1694-233");
    expect(base15Diag.expectedCheckChar).toBe("X");
    expect(base15Diag.suggestedCanonicalOrcid).toBe("0000-0002-1694-233X");

    const allRolesStatement = `Lead Researcher (0000-0002-1825-0097): ${NISO_CREDIT_ROLES.join(", ")} (lead).`;
    const matrix = parseCreditContributions(allRolesStatement);
    expect(matrix.authors).toEqual(["Lead Researcher"]);
    expect(matrix.activeRoles).toHaveLength(14);
    expect(matrix.entries[0]?.roleCount).toBe(14);
  });

  it("7. computes 100/100 pre-flight readiness when all 3 gates pass and supports collapsed Liquid Glass header mode", () => {
    const summary = evaluateManuscriptPreflightSummary({
      manuscriptText: CROSSREF_PRESETS[0]!.text,
      fundingText: FUNDING_PRESETS[1]!.text,
      creditText:
        "Lin Zhao (0000-0002-1825-0097): Conceptualization (lead), Methodology (equal), Writing – original draft (lead).",
    });

    expect(summary.isAllReady).toBe(true);
    expect(summary.readinessScore).toBe(100);
    expect(summary.fundingAudit.blindReviewAudit.isDoubleBlindSafe).toBe(true);

    const collapsedHtml = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialExpanded: false,
        initialManuscriptText: CROSSREF_PRESETS[0]!.text,
        initialFundingText: FUNDING_PRESETS[1]!.text,
        initialCreditText:
          "Lin Zhao (0000-0002-1825-0097): Conceptualization (lead).",
      }),
    );

    expect(collapsedHtml).toContain("门禁就绪度 100 / 100");
    expect(collapsedHtml).toContain("展开投稿预检门禁");
    expect(collapsedHtml).not.toContain('data-testid="preflight-pane-crossref"');
  });

  it("8. scrubs university names, custom advisor terms, and grant IDs across both HTML and encoded CRediT SVG in blind-review mode", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["SecretAdvisorZhang", "ConfidentialCatLab"],
    });

    const htmlFunding = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "funding",
        initialFundingText:
          "Acknowledgements: We thank Prof. SecretAdvisorZhang at Fudan University and 复旦大学化学系 (ConfidentialCatLab) under NSFC Grant 22173018.",
      }),
    );

    expect(htmlFunding).not.toContain("SecretAdvisorZhang");
    expect(htmlFunding).not.toContain("ConfidentialCatLab");
    expect(htmlFunding).not.toContain("Fudan University");
    expect(htmlFunding).not.toContain("复旦大学");
    expect(htmlFunding).not.toContain("22173018");
    expect(htmlFunding).toContain("[已脱敏]");
    expect(htmlFunding).toContain("[Anonymous University]");
    expect(htmlFunding).toContain("[匿名高校]");

    const htmlCredit = renderToStaticMarkup(
      createElement(LookupManuscriptPreflightPanel, {
        initialSubTab: "credit",
        initialCreditText:
          "SecretAdvisorZhang (0000-0002-1825-0097): Conceptualization (lead), Supervision (lead).",
      }),
    );

    expect(htmlCredit).not.toContain("SecretAdvisorZhang");
    expect(htmlCredit).toContain("0000-0002-1825-0097");
    const imgMatch =
      /data-testid="preflight-credit-matrix-svg-img"\s+src="(data:image\/svg\+xml;charset=utf-8,[^"]+)"/.exec(
        htmlCredit,
      );
    expect(imgMatch).not.toBeNull();
    const decodedSvg = decodeURIComponent(
      imgMatch![1]!.replace("data:image/svg+xml;charset=utf-8,", ""),
    );
    expect(decodedSvg).not.toContain("SecretAdvisorZhang");
    expect(decodedSvg).toContain("[已脱敏]");
  });
});
