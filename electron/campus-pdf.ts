import { createHash } from "node:crypto";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cleanDisplayDoi, normalizeDoi } from "../src/shared/literature/dedup.js";
import type { LiteratureDownloadAttempt, LiteratureSupplementItem } from "../src/shared/literature/types.js";
import { atomicWriteFile } from "./atomic-file.js";
import { BROWSER_UA, campusAwareFetch } from "./federated-literature.js";

const MAX_PDF_BYTES = 64 * 1024 * 1024;

function isValidHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

function extractMetaPdfUrl(html: string, baseUrl: string): string | undefined {
  for (const tag of html.matchAll(/<meta\s[^>]{1,2000}>/gi)) {
    const name = tag[0].match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name === "citation_pdf_url") {
      const content = tag[0].match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
      if (content) {
        try {
          const resolved = new URL(content, baseUrl);
          if (resolved.protocol === "https:") return resolved.href;
        } catch {
          // ignore malformed meta URL
        }
      }
    }
  }
  return undefined;
}

async function readBoundedBytes(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) throw new Error("空响应体");
  const cl = Number(res.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) {
    await res.body.cancel().catch(() => undefined);
    throw new Error("文件超出 64 MiB 上限");
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("文件流超出 64 MiB 上限");
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function isCompletePdf(bytes: Buffer): boolean {
  if (bytes.byteLength < 512) return false;
  const headerIndex = bytes.subarray(0, 64).indexOf("%PDF-");
  if (headerIndex < 0) return false;
  return bytes.subarray(Math.max(0, bytes.byteLength - 4096)).includes("%%EOF");
}

async function saveVerifiedPdf(bytes: Buffer, saveRoot: string, baseName: string): Promise<string> {
  await mkdir(saveRoot, { recursive: true });
  const root = await realpath(saveRoot);
  const safeName = baseName.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "paper";
  const dir = join(root, safeName);
  await mkdir(dir, { recursive: true });
  const resolvedDir = await realpath(dir);
  if (dirname(resolvedDir) !== root) {
    throw new Error("保存目录越界，已拒绝写入。");
  }
  const filePath = join(resolvedDir, `${safeName}.pdf`);
  try {
    await atomicWriteFile(filePath, bytes, { replace: false });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = await readFile(filePath).catch(() => undefined);
      if (existing && isCompletePdf(existing)) return filePath;
    }
    throw err;
  }
  return filePath;
}

export interface CampusPdfDownloadOptions {
  doi?: string;
  arxivId?: string;
  pmcid?: string;
  pdfUrl?: string;
  saveRoot: string;
  useEntitledAccess?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface CampusPdfDownloadResult {
  ok: boolean;
  pdfPath?: string;
  source?: string;
  isPreprint?: boolean;
  supplements: LiteratureSupplementItem[];
  attempts: LiteratureDownloadAttempt[];
  failureReason?: string;
}

/**
 * Retrieve full-text PDF directly over Campus Network / EasyConnect VPN or Open-Access
 * repositories using Chromium's system-proxy/VPN-aware network session.
 * Never attempts to solve or bypass CAPTCHAs / anti-bot gates.
 */
export async function downloadCampusOrOpenPdf(
  options: CampusPdfDownloadOptions,
): Promise<CampusPdfDownloadResult> {
  const attempts: LiteratureDownloadAttempt[] = [];
  const entitled = options.useEntitledAccess !== false;
  const doi = options.doi ? normalizeDoi(cleanDisplayDoi(options.doi)) : "";
  const pmcid = options.pmcid?.trim().toUpperCase();
  const candidates: Array<{ stage: string; url: string; isPreprint?: boolean }> = [];
  const addCandidate = (stage: string, rawUrl: unknown, isPreprint?: boolean) => {
    const valid = isValidHttpsUrl(rawUrl);
    if (!valid) return;
    if (!candidates.some((c) => c.url === valid)) {
      candidates.push({ stage, url: valid, isPreprint });
    }
  };

  if (options.pdfUrl) {
    addCandidate("record-pdf", options.pdfUrl);
  }

  const arxivFromDoi = doi ? /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(doi)?.[1] : undefined;
  const arxivId = options.arxivId?.replace(/^arxiv:/i, "") || arxivFromDoi;
  if (arxivId) {
    addCandidate("arxiv", `https://arxiv.org/pdf/${arxivId}.pdf`, true);
  }

  if (pmcid && /^PMC\d+$/.test(pmcid)) {
    addCandidate("europepmc", `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`);
  }

  // Query OpenAlex for all OA + Campus/Publisher PDF locations
  if (doi) {
    try {
      const oaRes = await campusAwareFetch(
        `https://api.openalex.org/works/https://doi.org/${doi}?mailto=research@illuminate.local`,
        {
          signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
          redirect: "follow",
          headers: { Accept: "application/json" },
        },
        options.fetchImpl,
      );
      if (oaRes.ok) {
        const meta = (await oaRes.json()) as Record<string, unknown>;
        const bestOa = meta.best_oa_location as Record<string, unknown> | undefined;
        if (bestOa?.pdf_url) {
          addCandidate("openalex-oa", bestOa.pdf_url, bestOa.version === "submittedVersion");
        }
        const locs = Array.isArray(meta.locations) ? (meta.locations as Array<Record<string, unknown>>) : [];
        for (const loc of locs) {
          if (loc?.is_oa === true && loc.pdf_url) {
            addCandidate("openalex-repo", loc.pdf_url, loc.version === "submittedVersion");
          } else if (entitled && loc?.pdf_url) {
            addCandidate("campus-entitled", loc.pdf_url, false);
          }
        }
        const ids = meta.ids as Record<string, unknown> | undefined;
        const foundPmc = typeof ids?.pmcid === "string"
          ? ids.pmcid.replace(/^https?:\/\/www\.ncbi\.nlm\.nih\.gov\/pmc\/articles\//i, "").replace(/\/$/, "")
          : "";
        if (/^PMC\d+$/i.test(foundPmc)) {
          addCandidate("europepmc", `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${foundPmc.toUpperCase()}&blobtype=pdf`);
        }
      } else {
        await oaRes.body?.cancel().catch(() => undefined);
      }
    } catch {
      options.signal?.throwIfAborted();
    }

    // Deterministic publisher direct PDF endpoints (work for both OA articles and Campus/EasyConnect entitled IPs)
    if (entitled) {
      const natureMatch = /^10\.1038\/([a-z0-9._-]+)$/i.exec(doi);
      if (natureMatch) {
        addCandidate("campus-nature", `https://www.nature.com/articles/${natureMatch[1]}.pdf`);
      }
      if (/^10\.1007\//i.test(doi)) {
        addCandidate("campus-springer", `https://link.springer.com/content/pdf/${doi}.pdf`);
      }
      if (/^10\.1103\//i.test(doi)) {
        const apsPart = doi.split("/")[1];
        const journalSlug = apsPart?.split(".")[0]?.toLowerCase();
        if (journalSlug) {
          addCandidate("campus-aps", `https://journals.aps.org/${journalSlug}/pdf/${doi}`);
        }
      }
    }
  }

  // Try each candidate URL in order
  const seedHash = createHash("sha256").update(doi || arxivId || pmcid || options.pdfUrl || "doc").digest("hex").slice(0, 20);
  let blockedByWebGate = false;

  for (const cand of candidates.slice(0, 7)) {
    options.signal?.throwIfAborted();
    try {
      const res = await campusAwareFetch(
        cand.url,
        {
          method: "GET",
          redirect: "follow",
          signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(22_000)]) : AbortSignal.timeout(22_000),
          headers: {
            Accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.8",
            "User-Agent": BROWSER_UA,
          },
        },
        options.fetchImpl,
      );

      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        if (res.status === 401 || res.status === 403) blockedByWebGate = true;
        attempts.push({
          stage: cand.stage,
          status: "error",
          message: `HTTP ${res.status}`,
        });
        continue;
      }

      const ct = (res.headers.get("content-type") || "").toLowerCase();
      const bytes = await readBoundedBytes(res, MAX_PDF_BYTES);

      if (isCompletePdf(bytes)) {
        const headerOffset = bytes.subarray(0, 64).indexOf("%PDF-");
        const cleanPdf = headerOffset > 0 ? bytes.subarray(headerOffset) : bytes;
        const pdfPath = await saveVerifiedPdf(cleanPdf, options.saveRoot, `${cand.stage}-${seedHash}`);
        attempts.push({
          stage: cand.stage,
          status: "ok",
          message: `已获取完整 PDF（${Math.round(cleanPdf.byteLength / 1024)} KiB）`,
        });
        return {
          ok: true,
          pdfPath,
          source: cand.stage,
          isPreprint: cand.isPreprint,
          supplements: [],
          attempts,
        };
      }

      // If landing page returned accessible HTML (no bot block) and lists citation_pdf_url, try that once
      if (ct.includes("text/html") && bytes.byteLength < 2 * 1024 * 1024) {
        const html = bytes.toString("utf8");
        const metaPdf = extractMetaPdfUrl(html, res.url || cand.url);
        if (metaPdf && !candidates.some((c) => c.url === metaPdf)) {
          candidates.push({ stage: `${cand.stage}-meta`, url: metaPdf, isPreprint: cand.isPreprint });
          attempts.push({
            stage: cand.stage,
            status: "skipped",
            message: "从着陆页发现 citation_pdf_url，继续获取 PDF",
          });
          continue;
        }
        blockedByWebGate = true;
      }

      attempts.push({
        stage: cand.stage,
        status: "error",
        message: "返回了网页或非 PDF 内容（可能需要浏览器校园网会话）",
      });
    } catch (err) {
      options.signal?.throwIfAborted();
      attempts.push({
        stage: cand.stage,
        status: "error",
        message: err instanceof Error ? err.message : "连接失败",
      });
    }
  }

  // Last resort when entitled: check DOI landing page for citation_pdf_url if not already tried
  if (entitled && doi && candidates.length === 0) {
    try {
      const landing = await campusAwareFetch(
        `https://doi.org/${doi}`,
        {
          method: "GET",
          redirect: "follow",
          signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
          headers: { "User-Agent": BROWSER_UA },
        },
        options.fetchImpl,
      );
      if (landing.ok && (landing.headers.get("content-type") || "").toLowerCase().includes("text/html")) {
        const html = (await readBoundedBytes(landing, 2 * 1024 * 1024)).toString("utf8");
        const metaPdf = extractMetaPdfUrl(html, landing.url || `https://doi.org/${doi}`);
        if (metaPdf) {
          const pdfRes = await campusAwareFetch(
            metaPdf,
            {
              method: "GET",
              redirect: "follow",
              signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
              headers: { Accept: "application/pdf", "User-Agent": BROWSER_UA },
            },
            options.fetchImpl,
          );
          if (pdfRes.ok) {
            const pdfBytes = await readBoundedBytes(pdfRes, MAX_PDF_BYTES);
            if (isCompletePdf(pdfBytes)) {
              const offset = pdfBytes.subarray(0, 64).indexOf("%PDF-");
              const cleanPdf = offset > 0 ? pdfBytes.subarray(offset) : pdfBytes;
              const pdfPath = await saveVerifiedPdf(cleanPdf, options.saveRoot, `campus-doi-${seedHash}`);
              attempts.push({ stage: "campus-doi-meta", status: "ok", message: "已通过校园网着陆页获取 PDF" });
              return { ok: true, pdfPath, source: "campus-doi-meta", supplements: [], attempts };
            }
          } else {
            await pdfRes.body?.cancel().catch(() => undefined);
          }
        }
      } else {
        await landing.body?.cancel().catch(() => undefined);
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  return {
    ok: false,
    supplements: [],
    attempts,
    failureReason: blockedByWebGate
      ? "出版社网关拦截了非浏览器直连（请确认 EasyConnect/校园网已连接，或点击「打开原文」在浏览器中直接下载 PDF 后拖入对话）。"
      : "未找到可直接下载的开放获取或校园网授权 PDF 流，可点击「打开原文」在浏览器查看。",
  };
}
