import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cleanDisplayDoi, normalizeDoi } from "../src/shared/literature/dedup.js";
import type {
  LiteratureDownloadAttempt,
  UniversityPortalConfig,
  UniversityPortalSessionStatus,
} from "../src/shared/literature/types.js";
import { atomicWriteFile, atomicWriteJson } from "./atomic-file.js";
import { resolveWithinRoot } from "./validation.js";

export const UNIVERSITY_AUTH_PARTITION = "persist:illuminate-university-auth";
const PORTAL_STATE_FILE = "university-portal.v1.json";
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

interface PersistedUniversityPortalState extends UniversityPortalConfig {
  version: 1;
  lastLoginAt?: string;
}

const ACADEMIC_COOKIE_DOMAIN_PATTERNS = [
  /\.edu(?:\.[a-z]{2})?$/i,
  /\.ac\.[a-z]{2}$/i,
  /carsi\.edu\.cn$/i,
  /webvpn/i,
  /ezproxy/i,
  /shibboleth/i,
  /nature\.com$/i,
  /springer\.com$/i,
  /ACS\.org$/i,
  /wiley\.com$/i,
  /sciencedirect\.com$/i,
  /elsevier\.com$/i,
  /rsc\.org$/i,
  /science\.org$/i,
  /ieee\.org$/i,
  /tandfonline\.com$/i,
  /oup\.com$/i,
  /aps\.org$/i,
  /cell\.com$/i,
  /cnki\.net$/i,
];

function sanitizeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function isCompletePdf(bytes: Buffer): boolean {
  if (bytes.byteLength < 512) return false;
  const headerIdx = bytes.subarray(0, 128).indexOf("%PDF-");
  if (headerIdx < 0) return false;
  return bytes.subarray(Math.max(0, bytes.byteLength - 4096)).includes("%%EOF");
}

function extractPdfLinksFromHtml(html: string, baseUrl: string): string[] {
  const results: string[] = [];
  const push = (candidate: string | undefined) => {
    if (!candidate) return;
    try {
      const resolved = new URL(candidate.replace(/&amp;/g, "&"), baseUrl);
      if (resolved.protocol === "https:" || resolved.protocol === "http:") {
        if (!results.includes(resolved.href)) results.push(resolved.href);
      }
    } catch {
      // ignore invalid URL
    }
  };

  for (const tag of html.matchAll(/<meta\s[^>]{1,2000}>/gi)) {
    const name = tag[0].match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name === "citation_pdf_url") {
      push(tag[0].match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]?.trim());
    }
  }

  for (const link of html.matchAll(/\bhref\s*=\s*["']([^"']{4,1024})["']/gi)) {
    const href = link[1]?.trim();
    if (!href) continue;
    if (
      /(?:\/doi\/(?:epdf|pdf|pdfdirect)\/|\/content\/pdf\/|\/articlepdf\/|\.pdf(?:$|[?#])|blobtype=pdf|pdfft\?)/i.test(
        href,
      ) &&
      !/supplement|moesm|_si\.pdf|supporting/i.test(href)
    ) {
      push(href);
    }
  }

  return results.slice(0, 5);
}

function looksLikeLoginOrVerificationGate(html: string, finalUrl: string): boolean {
  const lowerUrl = finalUrl.toLowerCase();
  if (
    /(?:\/login|\/signin|\/auth|shibboleth|idp\/profile|carsi|cas\/login|webvpn.*login)/i.test(
      lowerUrl,
    )
  ) {
    return true;
  }
  return /(?:verify you are human|cf-turnstile|g-recaptcha|hcaptcha|access through your institution|institutional login|sign in via your institution)/i.test(
    html.slice(0, 32_000),
  );
}

async function readBoundedResponse(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) throw new Error("响应体为空");
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body.cancel().catch(() => undefined);
    throw new Error("文件超过 64 MiB 安全上限");
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("流式下载超过 64 MiB 安全上限");
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function savePdfAtomically(bytes: Buffer, saveRoot: string, folderSlug: string): Promise<string> {
  const offset = bytes.subarray(0, 128).indexOf("%PDF-");
  const cleanBytes = offset > 0 ? bytes.subarray(offset) : bytes;
  await mkdir(saveRoot, { recursive: true });
  const rootReal = await realpath(saveRoot);
  const safeSlug =
    folderSlug
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 84) || "paper";
  const subDir = join(rootReal, safeSlug);
  await mkdir(subDir, { recursive: true });
  const subReal = await realpath(subDir);
  if (dirname(subReal) !== rootReal) {
    throw new Error("PDF 保存目录超出受控范围");
  }
  const targetFile = join(subReal, `${safeSlug}.pdf`);
  try {
    await atomicWriteFile(targetFile, cleanBytes, { replace: false });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = await readFile(targetFile).catch(() => undefined);
      if (existing && isCompletePdf(existing)) return targetFile;
    }
    throw err;
  }
  return targetFile;
}

export function applyInstitutionalProxyTemplate(
  targetUrl: string,
  proxyTemplate?: string,
): string | undefined {
  const cleanTemplate = proxyTemplate?.trim();
  if (!cleanTemplate) return undefined;
  if (cleanTemplate.includes("{url}")) {
    return sanitizeHttpsUrl(cleanTemplate.replace("{url}", encodeURIComponent(targetUrl))) ??
      sanitizeHttpsUrl(cleanTemplate.replace("{url}", targetUrl));
  }
  if (/[=?]$/.test(cleanTemplate)) {
    return sanitizeHttpsUrl(`${cleanTemplate}${encodeURIComponent(targetUrl)}`);
  }
  return sanitizeHttpsUrl(`${cleanTemplate.replace(/\/+$/, "")}/login?url=${encodeURIComponent(targetUrl)}`);
}

export function buildInstitutionalCandidateUrls(params: {
  doi?: string;
  pdfUrl?: string;
  landingUrl?: string;
  proxyTemplate?: string;
}): Array<{ stage: string; url: string }> {
  const doi = params.doi ? normalizeDoi(cleanDisplayDoi(params.doi)) : "";
  const list: Array<{ stage: string; url: string }> = [];
  const push = (stage: string, raw?: string) => {
    const clean = sanitizeHttpsUrl(raw);
    if (!clean) return;
    if (params.proxyTemplate?.trim()) {
      const proxied = applyInstitutionalProxyTemplate(clean, params.proxyTemplate);
      if (proxied && !list.some((item) => item.url === proxied)) {
        list.push({ stage: `${stage}-proxy`, url: proxied });
      }
    }
    if (!list.some((item) => item.url === clean)) {
      list.push({ stage, url: clean });
    }
  };

  if (params.pdfUrl) push("univ-record-pdf", params.pdfUrl);

  if (doi) {
    const nature = /^10\.1038\/([a-z0-9._-]+)$/i.exec(doi);
    if (nature) push("univ-nature", `https://www.nature.com/articles/${nature[1]}.pdf`);
    if (/^10\.1007\//i.test(doi)) {
      push("univ-springer", `https://link.springer.com/content/pdf/${doi}.pdf`);
    }
    if (/^10\.1021\//i.test(doi)) {
      push("univ-acs", `https://pubs.acs.org/doi/pdf/${doi}`);
    }
    if (/^10\.1002\//i.test(doi)) {
      push("univ-wiley", `https://onlinelibrary.wiley.com/doi/pdfdirect/${doi}?download=true`);
    }
    if (/^10\.1126\//i.test(doi)) {
      push("univ-science", `https://www.science.org/doi/pdf/${doi}?download=true`);
    }
    if (/^10\.1080\//i.test(doi)) {
      push("univ-tandf", `https://www.tandfonline.com/doi/pdf/${doi}?needAccess=true`);
    }
    if (/^10\.1103\//i.test(doi)) {
      const apsPart = doi.split("/")[1];
      const slug = apsPart?.split(".")[0]?.toLowerCase();
      if (slug) push("univ-aps", `https://journals.aps.org/${slug}/pdf/${doi}`);
    }
    push("univ-doi-landing", `https://doi.org/${doi}`);
  }

  if (params.landingUrl) push("univ-landing", params.landingUrl);
  return list;
}

/**
 * Manages the user's legitimate University Official Portal / Library / WebVPN / CARSI
 * authenticated Chromium session in Electron (`persist:illuminate-university-auth`).
 *
 * Security & Compliance Invariants:
 * - Users authenticate themselves directly inside a visible Electron BrowserWindow.
 * - Never automates credentials, never bypasses paywalls, and never solves CAPTCHAs.
 * - Reuses only the cookies & SSO session established by the user in their partition.
 */
export class UniversityPortalSessionService {
  private readonly configPath: string;
  private cachedConfig?: PersistedUniversityPortalState;
  private loginWindow: import("electron").BrowserWindow | null = null;
  private readonly statusListeners = new Set<(status: UniversityPortalSessionStatus) => void>();

  constructor(readonly literatureDirectory: string) {
    this.configPath = resolveWithinRoot(literatureDirectory, PORTAL_STATE_FILE);
  }

  onStatusChanged(listener: (status: UniversityPortalSessionStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(status: UniversityPortalSessionStatus): void {
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch {
        // isolate listener error
      }
    }
  }

  private async loadConfig(): Promise<PersistedUniversityPortalState> {
    if (this.cachedConfig) return this.cachedConfig;
    await mkdir(this.literatureDirectory, { recursive: true });
    if (existsSync(this.configPath)) {
      try {
        const raw = JSON.parse(await readFile(this.configPath, "utf8")) as Partial<PersistedUniversityPortalState>;
        this.cachedConfig = {
          version: 1,
          schoolName: typeof raw.schoolName === "string" ? raw.schoolName.trim().slice(0, 120) : "",
          portalUrl: sanitizeHttpsUrl(raw.portalUrl) ?? "https://www.carsi.edu.cn/",
          ...(typeof raw.proxyTemplate === "string" && raw.proxyTemplate.trim()
            ? { proxyTemplate: raw.proxyTemplate.trim().slice(0, 512) }
            : {}),
          ...(typeof raw.lastLoginAt === "string" ? { lastLoginAt: raw.lastLoginAt } : {}),
        };
        return this.cachedConfig;
      } catch {
        // fall back to default
      }
    }
    this.cachedConfig = {
      version: 1,
      schoolName: "",
      portalUrl: "https://www.carsi.edu.cn/",
    };
    return this.cachedConfig;
  }

  private async persistConfig(next: PersistedUniversityPortalState): Promise<void> {
    this.cachedConfig = next;
    await mkdir(this.literatureDirectory, { recursive: true });
    await atomicWriteJson(this.configPath, next);
  }

  private isElectronMain(): boolean {
    return Boolean(process.versions.electron && process.type === "browser");
  }

  async getStatus(): Promise<UniversityPortalSessionStatus> {
    const cfg = await this.loadConfig();
    let cookieCount = 0;
    const domainSet = new Set<string>();

    if (this.isElectronMain()) {
      try {
        const { session } = await import("electron");
        const authSession = session.fromPartition(UNIVERSITY_AUTH_PARTITION);
        const cookies = await authSession.cookies.get({});
        cookieCount = cookies.length;
        for (const c of cookies) {
          const dom = (c.domain || "").replace(/^\./, "").toLowerCase();
          if (!dom) continue;
          if (
            ACADEMIC_COOKIE_DOMAIN_PATTERNS.some((pat) => pat.test(dom)) ||
            (cfg.portalUrl && dom.includes(new URL(cfg.portalUrl).hostname.replace(/^www\./, "")))
          ) {
            domainSet.add(dom);
          }
        }
      } catch {
        // Session unavailable outside active Electron runtime
      }
    }

    const authenticatedDomains = [...domainSet].slice(0, 16);
    const loggedIn = authenticatedDomains.length > 0 || cookieCount >= 3;

    return {
      loggedIn,
      schoolName: cfg.schoolName,
      portalUrl: cfg.portalUrl,
      ...(cfg.proxyTemplate ? { proxyTemplate: cfg.proxyTemplate } : {}),
      cookieCount,
      authenticatedDomains,
      windowOpen: Boolean(this.loginWindow && !this.loginWindow.isDestroyed()),
      ...(cfg.lastLoginAt ? { lastLoginAt: cfg.lastLoginAt } : {}),
    };
  }

  async savePortalConfig(patch: Partial<UniversityPortalConfig>): Promise<UniversityPortalSessionStatus> {
    const current = await this.loadConfig();
    const nextPortal =
      patch.portalUrl !== undefined
        ? sanitizeHttpsUrl(patch.portalUrl) ?? current.portalUrl
        : current.portalUrl;
    const next: PersistedUniversityPortalState = {
      ...current,
      schoolName:
        patch.schoolName !== undefined
          ? patch.schoolName.trim().slice(0, 120)
          : current.schoolName,
      portalUrl: nextPortal,
      proxyTemplate:
        patch.proxyTemplate !== undefined
          ? patch.proxyTemplate.trim().slice(0, 512) || undefined
          : current.proxyTemplate,
    };
    await this.persistConfig(next);
    const status = await this.getStatus();
    this.emitStatus(status);
    return status;
  }

  async openLoginWindow(options?: {
    targetUrl?: string;
    schoolName?: string;
    portalUrl?: string;
    proxyTemplate?: string;
    parentWindow?: import("electron").BrowserWindow | null;
  }): Promise<UniversityPortalSessionStatus> {
    if (
      options?.schoolName !== undefined ||
      options?.portalUrl !== undefined ||
      options?.proxyTemplate !== undefined
    ) {
      await this.savePortalConfig({
        schoolName: options.schoolName,
        portalUrl: options.portalUrl,
        proxyTemplate: options.proxyTemplate,
      });
    }

    const cfg = await this.loadConfig();
    const destination =
      sanitizeHttpsUrl(options?.targetUrl) ??
      sanitizeHttpsUrl(cfg.portalUrl) ??
      "https://www.carsi.edu.cn/";

    if (!this.isElectronMain()) {
      return this.getStatus();
    }

    const { BrowserWindow, session } = await import("electron");
    const authSession = session.fromPartition(UNIVERSITY_AUTH_PARTITION);

    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.focus();
      if (options?.targetUrl) {
        await this.loginWindow.loadURL(destination).catch(() => undefined);
      }
      return this.getStatus();
    }

    const win = new BrowserWindow({
      width: 1120,
      height: 780,
      minWidth: 760,
      minHeight: 540,
      parent: options?.parentWindow ?? undefined,
      title: `${cfg.schoolName ? `${cfg.schoolName} · ` : ""}高校官网与数据库机构认证（登录完成后关闭此窗口即可自动批量下载）`,
      autoHideMenuBar: true,
      webPreferences: {
        partition: UNIVERSITY_AUTH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    this.loginWindow = win;

    // Allow SSO / Institutional popups inside the same persistent university session partition
    win.webContents.setWindowOpenHandler(({ url }) => {
      const safe = sanitizeHttpsUrl(url);
      if (safe) {
        void win.loadURL(safe).catch(() => undefined);
      }
      return { action: "deny" };
    });

    const refreshTitleAndRecordLogin = async () => {
      if (win.isDestroyed()) return;
      const status = await this.getStatus();
      if (status.loggedIn) {
        const now = new Date().toISOString();
        const latestCfg = await this.loadConfig();
        await this.persistConfig({ ...latestCfg, lastLoginAt: now });
        if (!win.isDestroyed()) {
          win.setTitle(
            `已检测到机构登录会话 (${status.authenticatedDomains.length || status.cookieCount} 项凭证) · 可直接关闭窗口返回 illuminate 批量下载`,
          );
        }
      }
      this.emitStatus(await this.getStatus());
    };

    win.webContents.on("did-navigate", () => {
      void refreshTitleAndRecordLogin();
    });
    win.webContents.on("did-finish-load", () => {
      void refreshTitleAndRecordLogin();
    });
    win.on("closed", () => {
      this.loginWindow = null;
      void authSession.cookies.flushStore().catch(() => undefined);
      void this.getStatus().then((st) => this.emitStatus(st));
    });

    await win.loadURL(destination).catch(() => undefined);
    return this.getStatus();
  }

  async logoutSession(): Promise<UniversityPortalSessionStatus> {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.close();
      this.loginWindow = null;
    }
    if (this.isElectronMain()) {
      try {
        const { session } = await import("electron");
        const authSession = session.fromPartition(UNIVERSITY_AUTH_PARTITION);
        await authSession.clearStorageData({
          storages: ["cookies", "localstorage", "cachestorage", "indexdb", "serviceworkers"],
        });
        await authSession.cookies.flushStore();
      } catch {
        // ignore outside Electron runtime
      }
    }
    const cfg = await this.loadConfig();
    const { lastLoginAt: _removed, ...rest } = cfg;
    await this.persistConfig(rest);
    const status = await this.getStatus();
    this.emitStatus(status);
    return status;
  }

  /**
   * Attempts to download a paper PDF using the user's authenticated university
   * Chromium session (`persist:illuminate-university-auth`).
   * Never attempts to solve CAPTCHAs or bypass paywalls; returns `needsUserAuth: true`
   * if an institutional login / verification gate is encountered.
   */
  async downloadAuthenticatedPdf(options: {
    doi?: string;
    pdfUrl?: string;
    landingUrl?: string;
    saveRoot: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }): Promise<{
    ok: boolean;
    pdfPath?: string;
    source?: string;
    needsUserAuth?: boolean;
    attempts: LiteratureDownloadAttempt[];
    error?: string;
  }> {
    const attempts: LiteratureDownloadAttempt[] = [];
    const cfg = await this.loadConfig();
    const candidates = buildInstitutionalCandidateUrls({
      doi: options.doi,
      pdfUrl: options.pdfUrl,
      landingUrl: options.landingUrl,
      proxyTemplate: cfg.proxyTemplate,
    });

    if (candidates.length === 0) {
      return {
        ok: false,
        attempts,
        error: "缺少可用于高校机构下载的 DOI 或原文链接。",
      };
    }

    const doFetch = async (url: string, init: RequestInit): Promise<Response> => {
      if (options.fetchImpl) {
        return options.fetchImpl(url, init);
      }
      if (this.isElectronMain()) {
        const { session } = await import("electron");
        const authSession = session.fromPartition(UNIVERSITY_AUTH_PARTITION);
        return authSession.fetch(url, {
          ...init,
          credentials: "include",
          bypassCustomProtocolHandlers: true,
        });
      }
      return fetch(url, init);
    };

    const seed = createHash("sha256")
      .update(options.doi || options.pdfUrl || options.landingUrl || "univ-paper")
      .digest("hex")
      .slice(0, 20);
    let encounteredAuthGate = false;

    for (const candidate of candidates.slice(0, 8)) {
      options.signal?.throwIfAborted();
      try {
        const timeout = AbortSignal.timeout(25_000);
        const combinedSignal = options.signal
          ? AbortSignal.any([options.signal, timeout])
          : timeout;

        const res = await doFetch(candidate.url, {
          method: "GET",
          redirect: "follow",
          signal: combinedSignal,
          headers: {
            Accept: "application/pdf,text/html;q=0.9,*/*;q=0.8",
            "User-Agent": BROWSER_UA,
          },
        });

        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          if (res.status === 401 || res.status === 403) {
            encounteredAuthGate = true;
          }
          attempts.push({
            stage: candidate.stage,
            status: "error",
            message: `机构会话请求返回 HTTP ${res.status}`,
          });
          continue;
        }

        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        const bytes = await readBoundedResponse(res, MAX_PDF_BYTES);

        if (isCompletePdf(bytes)) {
          const pdfPath = await savePdfAtomically(
            bytes,
            options.saveRoot,
            `${candidate.stage}-${seed}`,
          );
          attempts.push({
            stage: candidate.stage,
            status: "ok",
            message: `通过学校官网认证会话成功下载全文 PDF（${Math.round(bytes.byteLength / 1024)} KiB）`,
          });
          return {
            ok: true,
            pdfPath,
            source: "university_portal_session",
            attempts,
          };
        }

        if (contentType.includes("text/html") && bytes.byteLength < 3 * 1024 * 1024) {
          const html = bytes.toString("utf8");
          const finalUrl = res.url || candidate.url;
          if (looksLikeLoginOrVerificationGate(html, finalUrl)) {
            encounteredAuthGate = true;
          }
          const discoveredPdfs = extractPdfLinksFromHtml(html, finalUrl);
          let appended = 0;
          for (const pdfHref of discoveredPdfs) {
            if (!candidates.some((c) => c.url === pdfHref)) {
              candidates.push({ stage: `${candidate.stage}-pdf`, url: pdfHref });
              appended += 1;
            }
          }
          if (appended > 0) {
            attempts.push({
              stage: candidate.stage,
              status: "skipped",
              message: `从机构授权页面解析到 ${appended} 个全文 PDF 链接，继续提取`,
            });
            continue;
          }
        }

        attempts.push({
          stage: candidate.stage,
          status: "error",
          message: "页面未直接返回 PDF 流（可能需在学校官网窗口确认登录）",
        });
      } catch (err) {
        options.signal?.throwIfAborted();
        attempts.push({
          stage: candidate.stage,
          status: "error",
          message: err instanceof Error ? err.message : "机构会话连接异常",
        });
      }
    }

    return {
      ok: false,
      needsUserAuth: encounteredAuthGate,
      attempts,
      error: encounteredAuthGate
        ? "需要在学校官网认证窗口完成登录或机构数据库授权验证（系统严格遵循合规守则，不自动绕过验证网关）。"
        : "通过当前学校会话暂未获取到直连 PDF 流，可先点击「登录学校官网账号」进入数据库门户后再批量重试。",
    };
  }
}
