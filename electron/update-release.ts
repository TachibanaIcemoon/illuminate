import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { z } from "zod";

const repository = "TachibanaIcemoon/illuminate";
const releasesAPI = "https://api.github.com/repos/" + repository + "/releases?per_page=100";
const releaseBase = "https://github.com/" + repository + "/releases";
const downloadHosts = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const assetSchema = z.object({
  name: z.string(), state: z.string(), size: z.number().int().positive().max(2 ** 31),
  digest: z.string().regex(/^sha256:[a-f0-9]{64}$/), browser_download_url: z.string(),
});
const releaseSchema = z.object({
  tag_name: z.string(), draft: z.boolean(), prerelease: z.boolean(), assets: z.array(z.unknown()),
});

export interface UpdateAsset {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface WindowsUpdateRelease {
  version: string;
  page: string;
  installer: UpdateAsset;
  portable: UpdateAsset;
}

function parseVersion(value: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta)(?:\.(0|[1-9]\d*))?)?$/.exec(value);
  if (!match) return;
  const core = match.slice(1, 4).join(".");
  const stage = match[4];
  const order = [Number(match[1]), Number(match[2]), Number(match[3]), stage === "alpha" ? 0 : stage === "beta" ? 1 : 2,
    match[5] === undefined ? -1 : Number(match[5])];
  if (order.some((value) => !Number.isSafeInteger(value))) return;
  return { core, stage, order };
}

function compare(left: number[], right: number[]): number {
  for (const [index, value] of left.entries()) {
    if (value !== right[index]) return value < right[index] ? -1 : 1;
  }
  return 0;
}

export function selectWindowsUpdate(data: unknown, currentVersion: string): WindowsUpdateRelease | undefined {
  const current = parseVersion(currentVersion);
  if (!current || !Array.isArray(data)) throw new Error("无法识别软件版本或 GitHub 发行列表。");
  let best: { release: WindowsUpdateRelease; order: number[] } | undefined;
  for (const entry of data) {
    const decoded = releaseSchema.safeParse(entry);
    if (!decoded.success) continue;
    const row = decoded.data;
    if (row.draft || !row.tag_name.startsWith("v")) continue;
    const version = row.tag_name.slice(1);
    const candidate = parseVersion(version);
    if (!candidate || !!candidate.stage !== row.prerelease || (!current.stage && candidate.stage) ||
        compare(candidate.order, best?.order ?? current.order) <= 0) continue;

    const assets = row.assets.flatMap((value) => {
      const decoded = assetSchema.safeParse(value);
      return decoded.success ? [decoded.data] : [];
    });
    const getAsset = (name: string): UpdateAsset | undefined => {
      const url = releaseBase + "/download/" + row.tag_name + "/" + name;
      const asset = assets.find((item) => item.name === name && item.state === "uploaded" && item.browser_download_url === url);
      if (asset) return { name, url, bytes: asset.size, sha256: asset.digest.slice(7) };
    };
    const installer = getAsset("illuminate-Setup-" + candidate.core + ".exe");
    const portable = getAsset("illuminate-Portable-" + candidate.core + ".zip");
    if (installer && portable) {
      best = { order: candidate.order, release: { version, page: releaseBase + "/tag/" + row.tag_name, installer, portable } };
    }
  }
  return best?.release;
}

export async function checkGitHubWindowsUpdate(currentVersion: string, request = fetch): Promise<WindowsUpdateRelease | undefined> {
  const response = await request(releasesAPI, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "illuminate-updates" },
    redirect: "error", signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error("GitHub 更新检查失败（HTTP " + response.status + "）。");
  return selectWindowsUpdate(await response.json(), currentVersion);
}

export async function downloadWindowsUpdate(
  asset: UpdateAsset, filename: string, progress: (fraction: number) => void,
  signal: AbortSignal, request = fetch,
): Promise<void> {
  let address = new URL(asset.url);
  let response: Response | undefined;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (address.protocol !== "https:" || address.username || address.password || address.port ||
        !downloadHosts.has(address.hostname)) throw new Error("GitHub 更新下载地址无效。");
    response = await request(address, { redirect: "manual", signal, headers: { "User-Agent": "illuminate-updates" } });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const destination = response.headers.get("location");
    await response.body?.cancel();
    if (!destination) throw new Error("GitHub 更新下载重定向无效。");
    address = new URL(destination, address);
    response = undefined;
  }
  if (!response?.ok || !response.body) throw new Error("GitHub 更新包下载失败。");
  const file = await open(filename, "wx");
  const hash = createHash("sha256");
  let received = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > asset.bytes) throw new Error("更新文件超过 GitHub 声明的大小。");
      hash.update(value);
      await file.writeFile(value);
      progress(received / asset.bytes);
    }
    if (received !== asset.bytes || hash.digest("hex") !== asset.sha256) throw new Error("更新文件的 SHA-256 或大小校验失败。");
  } finally {
    await reader.cancel().catch(() => undefined);
    await file.close();
  }
}
