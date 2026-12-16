import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyInstitutionalProxyTemplate,
  buildInstitutionalCandidateUrls,
  UniversityPortalSessionService,
} from "./university-session.js";

describe("University portal session & institutional PDF candidate resolution", () => {
  let tempDir: string | undefined;

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      tempDir = undefined;
    }
  });

  it("applies EZProxy and WebVPN proxy templates cleanly", () => {
    expect(
      applyInstitutionalProxyTemplate(
        "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c00001",
        "https://ezproxy.univ.edu.cn/login?url={url}",
      ),
    ).toBe(
      "https://ezproxy.univ.edu.cn/login?url=https%3A%2F%2Fpubs.acs.org%2Fdoi%2Fpdf%2F10.1021%2Facscatal.4c00001",
    );

    expect(
      applyInstitutionalProxyTemplate(
        "https://www.nature.com/articles/s41586-024-07000-1.pdf",
        "https://ezproxy.univ.edu.cn",
      ),
    ).toBe(
      "https://ezproxy.univ.edu.cn/login?url=https%3A%2F%2Fwww.nature.com%2Farticles%2Fs41586-024-07000-1.pdf",
    );
  });

  it("builds publisher PDF endpoints with institutional proxy priority", () => {
    const natureCandidates = buildInstitutionalCandidateUrls({
      doi: "10.1038/s41586-023-06792-0",
      proxyTemplate: "https://ezproxy.fudan.edu.cn/login?url={url}",
    });
    expect(natureCandidates[0]).toEqual({
      stage: "univ-nature-proxy",
      url: "https://ezproxy.fudan.edu.cn/login?url=https%3A%2F%2Fwww.nature.com%2Farticles%2Fs41586-023-06792-0.pdf",
    });
    expect(
      natureCandidates.some(
        (c) => c.url === "https://www.nature.com/articles/s41586-023-06792-0.pdf",
      ),
    ).toBe(true);

    const acsCandidates = buildInstitutionalCandidateUrls({
      doi: "10.1021/jacs.3c12345",
    });
    expect(acsCandidates[0]).toEqual({
      stage: "univ-acs",
      url: "https://pubs.acs.org/doi/pdf/10.1021/jacs.3c12345",
    });
  });

  it("persists university portal configuration safely on disk", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "illuminate-univ-test-"));
    const svc = new UniversityPortalSessionService(tempDir);
    const saved = await svc.savePortalConfig({
      schoolName: "复旦大学",
      portalUrl: "https://library.fudan.edu.cn/",
      proxyTemplate: "https://ezproxy.fudan.edu.cn/login?url={url}",
    });
    expect(saved.schoolName).toBe("复旦大学");
    expect(saved.portalUrl).toBe("https://library.fudan.edu.cn/");
    expect(saved.proxyTemplate).toBe("https://ezproxy.fudan.edu.cn/login?url={url}");
  });
});
