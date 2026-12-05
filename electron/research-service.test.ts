import { describe, expect, it, vi } from "vitest";
import { fetchGitHubReadme, searchResearchPapers } from "./research-service.js";

describe("research service", () => {
  it("maps Semantic Scholar results and requests the expected fields", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        new Response(
          JSON.stringify({
            data: [
              {
                paperId: "paper-1",
                title: "  A useful paper  ",
                abstract: "Abstract",
                year: 2025,
                url: "https://www.semanticscholar.org/paper/paper-1",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    await expect(searchResearchPapers("molecular spectra", fetchMock)).resolves.toEqual([
      {
        paperId: "paper-1",
        title: "A useful paper",
        abstract: "Abstract",
        year: 2025,
        url: "https://www.semanticscholar.org/paper/paper-1",
      },
    ]);
    const endpoint = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(endpoint.hostname).toBe("api.semanticscholar.org");
    expect(endpoint.searchParams.get("query")).toBe("molecular spectra");
    expect(endpoint.searchParams.get("limit")).toBe("8");
    expect(endpoint.searchParams.get("fields")).toContain("paperId");
  });

  it("reports an empty Semantic Scholar result", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );
    await expect(searchResearchPapers("no result", fetchMock)).rejects.toThrow(/没有检索到/);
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
