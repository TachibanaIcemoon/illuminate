import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { checkGitHubWindowsUpdate, downloadWindowsUpdate, selectWindowsUpdate, type UpdateAsset } from "./update-release.js";

const payload = "illuminate updater fixture";
const digest = createHash("sha256").update(payload).digest("hex");
const repo = "https://github.com/TachibanaIcemoon/illuminate/releases/download/";
function release(version: string) {
  const tag = "v" + version;
  const [core] = version.split("-");
  return { tag_name: tag, draft: false, prerelease: version.includes("-"), assets: [
    { name: "illuminate-Setup-" + core + ".exe", browser_download_url: repo + tag + "/illuminate-Setup-" + core + ".exe" },
    { name: "illuminate-Portable-" + core + ".zip", browser_download_url: repo + tag + "/illuminate-Portable-" + core + ".zip" },
  ].map((asset) => ({ ...asset, digest: "sha256:" + digest, state: "uploaded", size: payload.length })) };
}

describe("GitHub Windows updates", () => {
  it("chooses one release containing both validated Windows formats, in semantic version order", async () => {
    const incomplete = release("1.11.0");
    incomplete.assets.pop();
    const forged = release("1.12.0");
    forged.assets[0].browser_download_url = "https://example.com/update.exe";
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([incomplete, forged, release("1.9.0"), release("1.10.0")]));
    const update = await checkGitHubWindowsUpdate("0.1.0-alpha", request);
    expect(update?.version).toBe("1.10.0");
    expect(update?.installer.url).toContain("/v1.10.0/");
    expect(update?.portable.url).toContain("/v1.10.0/");
  });

  it("advances pre-releases and keeps stable installs on the stable channel", () => {
    const feed = [release("0.1.0-alpha.1"), release("0.1.0-beta"), release("0.1.0"), release("0.2.0-alpha")];
    expect(selectWindowsUpdate(feed, "0.1.0-alpha")?.version).toBe("0.2.0-alpha");
    expect(selectWindowsUpdate(feed.slice(0, 2), "0.1.0-alpha.1")?.version).toBe("0.1.0-beta");
    expect(selectWindowsUpdate(feed, "0.1.0")).toBeUndefined();
  });

  it("keeps the same pairing when the anonymous GitHub API is rate limited", async () => {
    const tag = "v0.2.0-alpha";
    const installer = "illuminate-Setup-0.2.0.exe";
    const portable = "illuminate-Portable-0.2.0.zip";
    const request = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
      const url = String(input);
      if (url.startsWith("https://api.github.com/")) return new Response(null, { status: 403 });
      if (url.endsWith("releases.atom")) return new Response(
        '<feed><link rel="alternate" href="https://github.com/TachibanaIcemoon/illuminate/releases/tag/' + tag + '" /></feed>',
      );
      if (url === repo + tag + "/SHA256SUMS.txt") return new Response(digest + "  " + installer + "\n" + digest + "  " + portable + "\n");
      if (options?.method === "HEAD") return new Response(null, { headers: { "content-length": "42" } });
      throw new Error("Unexpected update endpoint");
    });
    const update = await checkGitHubWindowsUpdate("0.1.0-alpha", request);
    expect(update?.version).toBe("0.2.0-alpha");
    expect(update?.portable.sha256).toBe(digest);
    expect(update?.installer.bytes).toBe(42);
  });

  it("only downloads through the GitHub asset hosts and verifies exact bytes before handoff", async () => {
    const folder = await mkdtemp(join(tmpdir(), "illuminate-update-test-"));
    const asset: UpdateAsset = { name: "test.zip", url: repo + "v0.2.0-alpha/test.zip", bytes: payload.length, sha256: digest };
    try {
      const accepted = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.redirect("https://release-assets.githubusercontent.com/download"))
        .mockResolvedValueOnce(new Response(payload));
      const path = join(folder, "verified.zip");
      await downloadWindowsUpdate(asset, path, () => undefined, AbortSignal.timeout(5_000), accepted);
      expect(await readFile(path, "utf8")).toBe(payload);
      const badHash = vi.fn<typeof fetch>().mockResolvedValue(new Response(payload.toUpperCase()));
      await expect(downloadWindowsUpdate(asset, join(folder, "bad.zip"), () => undefined, AbortSignal.timeout(5_000), badHash))
        .rejects.toThrow("SHA-256");
      const badHost = vi.fn<typeof fetch>().mockResolvedValue(Response.redirect("https://example.com/download"));
      await expect(downloadWindowsUpdate(asset, join(folder, "redirect.zip"), () => undefined, AbortSignal.timeout(5_000), badHost))
        .rejects.toThrow("地址");
      expect(badHost).toHaveBeenCalledTimes(1);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
