import { describe, expect, it, vi } from "vitest";
import { fetchGitHubReadme, searchResearchPapers } from "./research-service.js";

describe("research service", () => {
  it("uses the same web workflow for read-only searches",async()=>{
    const papers=await searchResearchPapers("example",async input=>String(input).includes("openalex")?
      Response.json({results:[{id:"https://openalex.org/W1",doi:"10.1234/example",title:"Example paper"}]}):new Response(""));
    expect(papers).toMatchObject([{title:"Example paper",url:"https://doi.org/10.1234/example"}]);
  });
  it("fetches a raw GitHub README and returns a canonical repository URL", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        new Response("# Project\n", { status: 200 }),
    );
    await expect(
      fetchGitHubReadme("https://github.com/openai/example.git/tree/main", fetchMock),
    ).resolves.toEqual({ text: "# Project\n", url: "https://github.com/openai/example" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://api.github.com/repos/openai/example/readme",
    );
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("accept")).toBe(
      "application/vnd.github.raw+json",
    );
  });

  it("rejects non-GitHub and malformed repository URLs before fetch", async () => {
    const fetchMock = vi.fn(async () => new Response("never"));
    await expect(fetchGitHubReadme("https://example.com/a/b", fetchMock)).rejects.toThrow(
      /github\.com/,
    );
    await expect(fetchGitHubReadme("https://github.com/only-owner", fetchMock)).rejects.toThrow(
      /缺少/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
