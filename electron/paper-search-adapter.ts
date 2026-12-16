import { spawn } from "node:child_process";
import { openArticle, openIndexedArticle, openRepositoryArticle, readArchiveSupplement, sizeArchiveSupplements } from "./open-article.js";
import { articleProvider } from "../src/shared/literature/articleProvider.js";
import { ArticleSourceError } from "./article-sources.js";
import { classifyDownloadFailure, downloadIssue } from "../src/shared/literature/downloadIssue.js";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  cleanDisplayDoi,
  deduplicateSearchRecords,
  extractDoiQuery,
  mergeLiteratureRecords,
  normalizeDoi,
  normalizeRawPaperSearchRecord,
} from "../src/shared/literature/dedup.js";
import {
  PAPERSEARCH_TESTED_COMMIT,
  PAPERSEARCH_TESTED_VERSION,
  type LiteratureAdapterSettings,
  type LiteratureCitationItem,
  type LiteratureCitationList,
  type LiteratureCitationLookupRequest,
  type LiteratureCitationResponse,
  type LiteratureDoiVerifyResponse,
  type LiteratureDownloadAttempt,
  type LiteratureJournalMetricsRequest,
  type LiteratureJournalMetricsResponse,
  type LiteratureJournalMetricsRow,
  type LiteratureSearchMode,
  type LiteratureSearchRequest,
  type LiteratureSearchResponse,
  type LiteratureSnippetItem,
  type LiteratureSnippetRequest,
  type LiteratureSnippetResponse,
  type LiteratureSupplementItem,
  type LiteratureZoteroCollection,
  type LiteratureZoteroDuplicateGroup,
  type LiteratureZoteroExportRequest,
  type LiteratureZoteroExportResponse,
  type LiteratureZoteroItem,
  type LiteratureZoteroStatus,
  type LiteratureZoteroTag,
  type PaperSearchConfigEntry,
  type PaperSearchEnvironmentStatus,
  type PaperSearchKeyTestResult,
  type PaperSearchLogEntry,
  type PaperSearchPlatformStatus,
  type PaperSearchSchoolStatus,
  type SchoolSetupRequest,
  type SchoolSetupResult,
  type SnippetContentKind,
  type UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import { atomicWriteFile } from "./atomic-file.js";
import { downloadCampusOrOpenPdf } from "./campus-pdf.js";
import {
  federatedSearchPapers,
  lookupCitationsFederated,
  searchSnippetsFederated,
  verifyDoisFederated,
} from "./federated-literature.js";

const MAX_LOG_ENTRIES = 60;
const MAX_OA_SUPPLEMENT_BYTES = 256 * 1024 * 1024;
const MAX_SUBPROCESS_OUTPUT_BYTES = 32 * 1024 * 1024;
const METRICS_DATA_SOURCE = "EasyScholar (JCR / 中国科学院文献情报中心 / 新锐分区)";
const METRICS_DATA_YEAR_NOTE = "最新收录年度（以 EasyScholar 实时返回为准）";

export interface SpawnExecutionRequest {
  executable: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Human-readable command summary already scrubbed of secrets for ring-buffer logging. */
  displayCommand: string;
}

export interface SpawnExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export type PaperSearchCommandRunner = (
  request: SpawnExecutionRequest,
) => Promise<SpawnExecutionResult>;

export interface ResolvedNodeRuntime {
  executable: string;
  useElectronRunAsNode: boolean;
}

export interface ResolvedPaperSearchRuntime {
  installed: boolean;
  /** Either node.exe (when running entryScript) or direct binary (.exe / POSIX bin). */
  executable?: string;
  /** Resolved JS entry script (e.g. `.../node_modules/papersearch/dist/cli.js`) when running via Node. */
  entryScript?: string;
  /** User-facing CLI path discovered on disk (e.g. `paper-search.cmd` or `dist/cli.js`). */
  cliPath?: string;
  useElectronRunAsNode: boolean;
}

interface ConfigKeyMetadata {
  category: PaperSearchConfigEntry["category"];
  label: string;
  description: string;
  testable: boolean;
  secret: boolean;
  signupUrl?: string;
}

const CONFIG_KEY_METADATA: Readonly<Record<string, ConfigKeyMetadata>> = {
  EASYSCHOLAR_KEY: {
    category: "recommended",
    label: "EasyScholar API Key",
    description: "查询期刊影响因子（IF / 5年 IF）、JCR 分区、中科院升级版/基础版分区与新锐分区必填",
    testable: true,
    secret: true,
    signupUrl: "https://www.easyscholar.cc/",
  },
  SEMANTIC_SCHOLAR_API_KEY: {
    category: "recommended",
    label: "Semantic Scholar API Key",
    description: "正文片段检索（Full Text Snippets）必填，并显著提升引文网络与元数据检索配额",
    testable: true,
    secret: true,
    signupUrl: "https://www.semanticscholar.org/product/api",
  },
  CROSSREF_MAILTO: {
    category: "recommended",
    label: "Crossref 优先通道联系邮箱",
    description: "填写常用邮箱即可进入 Crossref / OpenAlex 礼貌优先通道（无需注册）",
    testable: true,
    secret: false,
    signupUrl:
      "https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/",
  },
  PAPER_SEARCH_UNPAYWALL_EMAIL: {
    category: "recommended",
    label: "Unpaywall 开放获取查询邮箱",
    description: "启用 Unpaywall 合法开放获取（OA）PDF 发现通道的联系邮箱（无需注册）",
    testable: true,
    secret: false,
    signupUrl: "https://unpaywall.org/products/api",
  },
  YESCAPTCHA_KEY: {
    category: "recommended",
    label: "辅助验证服务密钥（可选）",
    description: "仅在外部工具配置支持时显示状态（Illuminate 默认由用户在可见浏览器窗口自行完成机构登录）",
    testable: false,
    secret: true,
  },
  ELSEVIER_API_KEY: {
    category: "publisher",
    label: "Elsevier / ScienceDirect / Scopus API Key",
    description: "支持 ScienceDirect 与 Scopus 文献检索及机构订阅全文 API 下载",
    testable: true,
    secret: true,
    signupUrl: "https://dev.elsevier.com/apikey/manage",
  },
  ELSEVIER_INSTTOKEN: {
    category: "publisher",
    label: "Elsevier 机构 InstToken（可选）",
    description: "高校/科研机构专享令牌，配合 Elsevier API Key 在校外获取订阅全文",
    testable: true,
    secret: true,
  },
  SPRINGER_API_KEY: {
    category: "publisher",
    label: "Springer Nature Meta API Key",
    description: "支持 Springer / Nature 元数据检索",
    testable: true,
    secret: true,
    signupUrl: "https://dev.springernature.com/",
  },
  SPRINGER_OPENACCESS_API_KEY: {
    category: "publisher",
    label: "Springer OpenAccess API Key",
    description: "支持 Springer Nature 开放获取全文接口检索与下载",
    testable: false,
    secret: true,
    signupUrl: "https://dev.springernature.com/",
  },
  WOS_API_KEY: {
    category: "search",
    label: "Web of Science Starter API Key",
    description: "启用 Clarivate Web of Science 核心合集文献检索",
    testable: true,
    secret: true,
    signupUrl: "https://developer.clarivate.com/apis",
  },
  IEEE_API_KEY: {
    category: "search",
    label: "IEEE Xplore API Key",
    description: "启用 IEEE Xplore 工程与计算机文献检索",
    testable: true,
    secret: true,
    signupUrl: "https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API",
  },
  PUBMED_API_KEY: {
    category: "search",
    label: "NCBI / PubMed E-utilities API Key",
    description: "将 PubMed 与 PMC 并发速率从 3 次/秒提升至 10 次/秒",
    testable: true,
    secret: true,
    signupUrl: "https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/",
  },
  OPENALEX_API_KEY: {
    category: "search",
    label: "OpenAlex API Key",
    description: "解除无密钥引文分页上限，获取超大被引文献全集",
    testable: true,
    secret: true,
    signupUrl: "https://openalex.org/settings/api",
  },
  CORE_API_KEY: {
    category: "search",
    label: "CORE 开放获取库 API Key",
    description: "提升 CORE 全球开放获取论文检索与下载稳定性",
    testable: true,
    secret: true,
    signupUrl: "https://core.ac.uk/services/api",
  },
  OPENAIRE_API_KEY: {
    category: "search",
    label: "OpenAIRE Graph API Token",
    description: "提升欧盟 OpenAIRE 科研图谱检索速率与配额",
    testable: true,
    secret: true,
    signupUrl: "https://develop.openaire.eu/",
  },
  PAPER_SEARCH_ZOTERO_SUPPLEMENTS: {
    category: "zotero",
    label: "归档 Zotero 时附带 Supporting Information",
    description: "设为 true（默认）时，向 Zotero 归档文献会一并挂载已保存的 SI 附件",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_ZOTERO_METRICS: {
    category: "zotero",
    label: "归档 Zotero 时写入期刊指标与被引",
    description: "设为 true 时，在归档至 Zotero 时将影响因子、分区与被引写入对应条目字段",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_ZOTERO_ZONE: {
    category: "zotero",
    label: "Zotero 分区表偏好",
    description: "可选 jcr、cas_upgraded（中科院升级版）、cas_base（基础版）或 xr（新锐分区）",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_ZOTERO_IMPACT_FIELD: {
    category: "zotero",
    label: "Zotero 影响因子写入字段",
    description: "自定义影响因子在 Zotero 条目中的目标字段名",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_ZOTERO_ZONE_FIELD: {
    category: "zotero",
    label: "Zotero 分区写入字段",
    description: "自定义期刊分区在 Zotero 条目中的目标字段名",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_ZOTERO_CITATIONS_FIELD: {
    category: "zotero",
    label: "Zotero 被引次数写入字段",
    description: "自定义被引次数在 Zotero 条目中的目标字段名",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_SCHOOL_ENABLED: {
    category: "school",
    label: "启用学校机构订阅下载通道",
    description: "安装桌面扩展并配置 CARSI / 高校联盟后设为 true，支持通过授权浏览器下载订阅全文与 SI",
    testable: false,
    secret: false,
  },
  PAPER_SEARCH_SCHOOL_AUTO_UPDATE: {
    category: "school",
    label: "桌面扩展自动同步更新",
    description: "PaperSearch CLI 升级后自动保持学校订阅桌面扩展版本一致",
    testable: false,
    secret: false,
  },
  DEFAULT_DOWNLOAD_PATH: {
    category: "network",
    label: "PaperSearch 默认下载目录",
    description: "未单独指定路径时 PaperSearch 保存全文 PDF 与附件的根目录",
    testable: false,
    secret: false,
  },
  HTTP_PROXY: {
    category: "network",
    label: "HTTP 代理地址",
    description: "访问国际学术数据源时可选的 HTTP 代理（注意访问中国知网时请勿开启全局海外代理）",
    testable: false,
    secret: true,
  },
  HTTPS_PROXY: {
    category: "network",
    label: "HTTPS 代理地址",
    description: "访问国际学术数据源时可选的 HTTPS 代理",
    testable: false,
    secret: true,
  },
  PAPER_SEARCH_MIRROR: {
    category: "network",
    label: "安装与更新镜像源策略",
    description: "可选 auto（自动测速优选）、official 或 china",
    testable: false,
    secret: false,
  },
};

/**
 * Strict allowlist of PaperSearch v0.9.1 user-writable configuration keys.
 */
export const ALLOWED_PAPERSEARCH_CONFIG_KEYS = new Set<string>([
  "SEMANTIC_SCHOLAR_API_KEY",
  "PAPER_SEARCH_UNPAYWALL_EMAIL",
  "UNPAYWALL_EMAIL",
  "CORE_API_KEY",
  "CORE_MAX_RESULTS_CAP",
  "WOS_API_KEY",
  "WOS_API_VERSION",
  "PUBMED_API_KEY",
  "NCBI_EMAIL",
  "NCBI_TOOL",
  "ELSEVIER_API_KEY",
  "ELSEVIER_INSTTOKEN",
  "IEEE_API_KEY",
  "EASYSCHOLAR_KEY",
  "SPRINGER_API_KEY",
  "SPRINGER_OPENACCESS_API_KEY",
  "CROSSREF_MAILTO",
  "OPENAIRE_API_KEY",
  "OPENALEX_API_KEY",
  "PAPER_SEARCH_SCHOOL_ENABLED",
  "PAPER_SEARCH_SCHOOL_DECLINED",
  "PAPER_SEARCH_SCHOOL_AUTO_UPDATE",
  "PAPER_SEARCH_SKILL_AUTO_UPDATE",
  "PAPER_SEARCH_UPDATE_NOTIFY",
  "PAPER_SEARCH_MIRROR",
  "PAPER_SEARCH_ZOTERO_SUPPLEMENTS",
  "PAPER_SEARCH_ZOTERO_METRICS",
  "PAPER_SEARCH_ZOTERO_ZONE",
  "PAPER_SEARCH_ZOTERO_IMPACT_FIELD",
  "PAPER_SEARCH_ZOTERO_ZONE_FIELD",
  "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD",
  "LOG_LEVEL",
  "DEFAULT_DOWNLOAD_PATH",
  "MAX_FILE_SIZE_MB",
  "RATE_LIMIT_REQUESTS_PER_MINUTE",
  "RATE_LIMIT_BURST",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "GOOGLE_SCHOLAR_PROXY_URL",
  "SCHOLAR_RATE_LIMIT_RPS",
  "SCHOLAR_MAX_RETRIES",
  "SCHOLAR_TIMEOUT_MS",
]);

const INTERNAL_HIDDEN_CONFIG_KEYS = new Set<string>([
  "ZOTERO_LOCAL_KEY",
  "PAPER_SEARCH_SCHOOL_EXECUTABLE",
]);

const DISPLAY_CONFIG_KEY_ORDER: readonly string[] = [
  "EASYSCHOLAR_KEY",
  "SEMANTIC_SCHOLAR_API_KEY",
  "CROSSREF_MAILTO",
  "PAPER_SEARCH_UNPAYWALL_EMAIL",
  "ELSEVIER_API_KEY",
  "ELSEVIER_INSTTOKEN",
  "SPRINGER_API_KEY",
  "SPRINGER_OPENACCESS_API_KEY",
  "WOS_API_KEY",
  "IEEE_API_KEY",
  "PUBMED_API_KEY",
  "OPENALEX_API_KEY",
  "CORE_API_KEY",
  "OPENAIRE_API_KEY",
  "PAPER_SEARCH_ZOTERO_SUPPLEMENTS",
  "PAPER_SEARCH_ZOTERO_METRICS",
  "PAPER_SEARCH_ZOTERO_ZONE",
  "PAPER_SEARCH_SCHOOL_ENABLED",
  "DEFAULT_DOWNLOAD_PATH",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "PAPER_SEARCH_MIRROR",
];

const TESTABLE_CONFIG_KEYS = new Set<string>([
  "EASYSCHOLAR_KEY",
  "SEMANTIC_SCHOLAR_API_KEY",
  "ELSEVIER_API_KEY",
  "ELSEVIER_INSTTOKEN",
  "SPRINGER_API_KEY",
  "WOS_API_KEY",
  "IEEE_API_KEY",
  "PUBMED_API_KEY",
  "CORE_API_KEY",
  "OPENAIRE_API_KEY",
  "OPENALEX_API_KEY",
  "PAPER_SEARCH_UNPAYWALL_EMAIL",
  "CROSSREF_MAILTO",
]);

const ALLOWED_SETTINGS_PAGES = new Set<string>([
  "about",
  "download",
  "wait",
  "keys",
  "zotero",
  ...ALLOWED_PAPERSEARCH_CONFIG_KEYS,
]);

export function isSensitiveConfigKey(key: string): boolean {
  const upper = key.toUpperCase();
  if (CONFIG_KEY_METADATA[upper]?.secret) return true;
  return (
    upper.endsWith("_KEY") ||
    upper.endsWith("_INSTTOKEN") ||
    upper.includes("TOKEN") ||
    upper.includes("SECRET") ||
    upper.includes("PROXY")
  );
}

export function maskSecretValue(key: string, rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";
  if (!isSensitiveConfigKey(key)) return trimmed;
  if (/^\*+$/.test(trimmed) || trimmed.includes("***") || /^\•+$/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 3)}••••••${trimmed.slice(-2)}`;
}

export function scrubSecretsFromLogText(
  text: string,
  extraSecrets: readonly string[] = [],
): string {
  let scrubbed = text;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      scrubbed = scrubbed.split(secret).join("***");
    }
  }
  scrubbed = scrubbed.replace(
    /\b([A-Z0-9_]*(?:_KEY|_INSTTOKEN|_TOKEN|_SECRET))\s*[=:]\s*([^\s"',;]+)/gi,
    "$1=***",
  );
  scrubbed = scrubbed.replace(
    /\b(config\s+set\s+[A-Z0-9_]*(?:_KEY|_INSTTOKEN|_TOKEN|_SECRET|_PROXY[A-Z0-9_]*))\s+(\S+)/gi,
    "$1 ***",
  );
  return scrubbed;
}

function splitPathEnv(env: NodeJS.ProcessEnv): string[] {
  const rawPath = env.PATH ?? env.Path ?? "";
  return rawPath
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"+|"+$/g, ""))
    .filter(Boolean);
}

/**
 * Resolves a Node.js executable for running `papersearch/dist/cli.js` with `shell: false`.
 * Prefers system `node.exe` / `node` on `PATH`, falling back to `process.execPath`
 * with `ELECTRON_RUN_AS_NODE=1` when packaged inside Electron.
 */
export function resolveNodeRuntime(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ResolvedNodeRuntime {
  const nodeBinName = platform === "win32" ? "node.exe" : "node";
  const pathDirs = splitPathEnv(env);

  for (const dir of pathDirs) {
    const candidate = join(dir, nodeBinName);
    if (existsSync(candidate)) {
      return { executable: candidate, useElectronRunAsNode: false };
    }
  }

  const standardCandidates =
    platform === "win32"
      ? [
          env.ProgramFiles ? join(env.ProgramFiles, "nodejs", "node.exe") : "",
          env["ProgramFiles(x86)"]
            ? join(env["ProgramFiles(x86)"], "nodejs", "node.exe")
            : "",
        ]
      : ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];

  for (const candidate of standardCandidates) {
    if (candidate && existsSync(candidate)) {
      return { executable: candidate, useElectronRunAsNode: false };
    }
  }

  const execBase = basename(process.execPath).toLowerCase();
  const isPlainNode = execBase === "node" || execBase === "node.exe";
  const isElectronBinary = Boolean(process.versions.electron) && !isPlainNode;
  return {
    executable: process.execPath,
    useElectronRunAsNode: isElectronBinary,
  };
}

function resolveJsTargetFromCmdShim(cmdPath: string): string | undefined {
  const cmdDir = dirname(cmdPath);
  const directSibling = join(cmdDir, "node_modules", "papersearch", "dist", "cli.js");
  if (existsSync(directSibling)) {
    return directSibling;
  }
  try {
    const content = readFileSync(cmdPath, "utf8");
    const match = /"%~dp0\\([^"\r\n]+?\.m?js)"/i.exec(content) ??
      /%~dp0\\([^\s"\r\n]+?\.m?js)/i.exec(content);
    if (match?.[1]) {
      const resolved = resolve(cmdDir, match[1].replace(/\\/g, "/"));
      if (existsSync(resolved)) return resolved;
    }
  } catch {
    // Ignore unreadable shim and continue discovery.
  }
  return undefined;
}

/**
 * Resolves `paper-search` without ever passing a `.cmd` batch script to `spawn(..., { shell: false })`.
 */
export function resolvePaperSearchRuntime(
  customCliPath = "",
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ResolvedPaperSearchRuntime {
  const nodeRuntime = resolveNodeRuntime(env, platform);
  const trimmedCustom = customCliPath.trim().replace(/^"+|"+$/g, "");

  if (trimmedCustom) {
    const ext = extname(trimmedCustom).toLowerCase();
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      if (existsSync(trimmedCustom)) {
        return {
          installed: true,
          executable: nodeRuntime.executable,
          entryScript: resolve(trimmedCustom),
          cliPath: resolve(trimmedCustom),
          useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
        };
      }
      return { installed: false, useElectronRunAsNode: false };
    }
    if (ext === ".cmd" || ext === ".bat") {
      if (existsSync(trimmedCustom)) {
        const entryScript = resolveJsTargetFromCmdShim(trimmedCustom);
        if (entryScript) {
          return {
            installed: true,
            executable: nodeRuntime.executable,
            entryScript,
            cliPath: resolve(trimmedCustom),
            useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
          };
        }
      }
      return { installed: false, useElectronRunAsNode: false };
    }
    if (existsSync(trimmedCustom)) {
      return {
        installed: true,
        executable: resolve(trimmedCustom),
        cliPath: resolve(trimmedCustom),
        useElectronRunAsNode: false,
      };
    }
    return { installed: false, useElectronRunAsNode: false };
  }

  if (platform === "win32") {
    const appData = env.APPDATA || join(homedir(), "AppData", "Roaming");
    const appDataEntry = join(appData, "npm", "node_modules", "papersearch", "dist", "cli.js");
    const appDataCmd = join(appData, "npm", "paper-search.cmd");
    if (existsSync(appDataEntry)) {
      return {
        installed: true,
        executable: nodeRuntime.executable,
        entryScript: appDataEntry,
        cliPath: existsSync(appDataCmd) ? appDataCmd : appDataEntry,
        useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
      };
    }

    for (const dir of splitPathEnv(env)) {
      const siblingJs = join(dir, "node_modules", "papersearch", "dist", "cli.js");
      const cmdCandidate = join(dir, "paper-search.cmd");
      if (existsSync(siblingJs)) {
        return {
          installed: true,
          executable: nodeRuntime.executable,
          entryScript: siblingJs,
          cliPath: existsSync(cmdCandidate) ? cmdCandidate : siblingJs,
          useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
        };
      }
      if (existsSync(cmdCandidate)) {
        const fromCmd = resolveJsTargetFromCmdShim(cmdCandidate);
        if (fromCmd) {
          return {
            installed: true,
            executable: nodeRuntime.executable,
            entryScript: fromCmd,
            cliPath: cmdCandidate,
            useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
          };
        }
      }
      const exeCandidate = join(dir, "paper-search.exe");
      if (existsSync(exeCandidate)) {
        return {
          installed: true,
          executable: exeCandidate,
          cliPath: exeCandidate,
          useElectronRunAsNode: false,
        };
      }
    }
    return { installed: false, useElectronRunAsNode: false };
  }

  // macOS / Linux discovery
  const posixJsCandidates = [
    "/opt/homebrew/lib/node_modules/papersearch/dist/cli.js",
    "/usr/local/lib/node_modules/papersearch/dist/cli.js",
    join(homedir(), ".npm-global", "lib", "node_modules", "papersearch", "dist", "cli.js"),
  ];
  for (const dir of splitPathEnv(env)) {
    const binCandidate = join(dir, "paper-search");
    const siblingJs = resolve(dir, "..", "lib", "node_modules", "papersearch", "dist", "cli.js");
    if (existsSync(siblingJs)) {
      return {
        installed: true,
        executable: nodeRuntime.executable,
        entryScript: siblingJs,
        cliPath: existsSync(binCandidate) ? binCandidate : siblingJs,
        useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
      };
    }
    if (existsSync(binCandidate)) {
      return {
        installed: true,
        executable: binCandidate,
        cliPath: binCandidate,
        useElectronRunAsNode: false,
      };
    }
  }
  for (const candidate of posixJsCandidates) {
    if (existsSync(candidate)) {
      return {
        installed: true,
        executable: nodeRuntime.executable,
        entryScript: candidate,
        cliPath: candidate,
        useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
      };
    }
  }

  return { installed: false, useElectronRunAsNode: false };
}

function resolveNpmCliInvocation(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { executable: string; prefixArgs: string[]; useElectronRunAsNode: boolean } | undefined {
  const nodeRuntime = resolveNodeRuntime(env, platform);
  if (platform === "win32") {
    const nodeDir = dirname(nodeRuntime.executable);
    const appData = env.APPDATA || join(homedir(), "AppData", "Roaming");
    const npmCliCandidates = [
      join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
      join(appData, "npm", "node_modules", "npm", "bin", "npm-cli.js"),
      env.ProgramFiles
        ? join(env.ProgramFiles, "nodejs", "node_modules", "npm", "bin", "npm-cli.js")
        : "",
    ];
    for (const dir of splitPathEnv(env)) {
      npmCliCandidates.push(join(dir, "node_modules", "npm", "bin", "npm-cli.js"));
    }
    for (const candidate of npmCliCandidates) {
      if (candidate && existsSync(candidate)) {
        return {
          executable: nodeRuntime.executable,
          prefixArgs: [candidate],
          useElectronRunAsNode: nodeRuntime.useElectronRunAsNode,
        };
      }
    }
    return undefined;
  }

  for (const dir of splitPathEnv(env)) {
    const npmBin = join(dir, "npm");
    if (existsSync(npmBin)) {
      return { executable: npmBin, prefixArgs: [], useElectronRunAsNode: false };
    }
  }
  return undefined;
}

export function detectInstalledBrowser(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform === "win32") {
    const candidates: Array<{ label: string; path: string }> = [
      {
        label: "Google Chrome",
        path: join(env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      },
      {
        label: "Google Chrome",
        path: join(
          env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        ),
      },
      ...(env.LOCALAPPDATA
        ? [
            {
              label: "Google Chrome",
              path: join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
            },
          ]
        : []),
      {
        label: "Microsoft Edge",
        path: join(
          env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
          "Microsoft",
          "Edge",
          "Application",
          "msedge.exe",
        ),
      },
      {
        label: "Microsoft Edge",
        path: join(env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
      },
    ];
    const hit = candidates.find((item) => existsSync(item.path));
    return hit ? `${hit.label} (${hit.path})` : undefined;
  }
  if (platform === "darwin") {
    if (existsSync("/Applications/Google Chrome.app")) {
      return "Google Chrome (/Applications/Google Chrome.app)";
    }
    if (existsSync("/Applications/Microsoft Edge.app")) {
      return "Microsoft Edge (/Applications/Microsoft Edge.app)";
    }
    return undefined;
  }
  for (const [label, bin] of [
    ["Google Chrome", "/usr/bin/google-chrome"],
    ["Chromium", "/usr/bin/chromium"],
    ["Microsoft Edge", "/usr/bin/microsoft-edge"],
  ] as const) {
    if (existsSync(bin)) return `${label} (${bin})`;
  }
  return undefined;
}

export function detectZoteroExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(
      (item): item is string => Boolean(item),
    );
    for (const root of roots) {
      const candidate = join(root, "Zotero", "zotero.exe");
      if (existsSync(candidate)) return candidate;
    }
    return undefined;
  }
  if (platform === "darwin") {
    const macApp = "/Applications/Zotero.app";
    return existsSync(macApp) ? macApp : undefined;
  }
  for (const candidate of [
    "/usr/bin/zotero",
    "/usr/local/bin/zotero",
    "/opt/zotero/zotero",
    join(homedir(), "Zotero", "zotero"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Default safe subprocess runner: ALWAYS sets `shell: false` and `windowsHide: true`.
 */
export async function defaultSpawnRunner(
  request: SpawnExecutionRequest,
): Promise<SpawnExecutionResult> {
  const startedAt = Date.now();
  const timeoutMs = request.timeoutMs ?? 60_000;

  return new Promise<SpawnExecutionResult>((resolvePromise, rejectPromise) => {
    if (request.signal?.aborted) {
      rejectPromise(new Error("操作已取消。"));
      return;
    }

    const child = spawn(request.executable, request.args, {
      shell: false,
      windowsHide: true,
      cwd: request.cwd,
      env: request.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const killChild = () => {
      try {
        child.kill();
      } catch {
        // Ignore already-terminated child process.
      }
    };

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            killChild();
          }, timeoutMs)
        : undefined;

    const onAbort = () => {
      killChild();
    };
    request.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes < MAX_SUBPROCESS_OUTPUT_BYTES) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.byteLength;
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes < MAX_SUBPROCESS_OUTPUT_BYTES) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.byteLength;
      }
    });

    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(error);
    });

    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (request.signal?.aborted) {
        rejectPromise(new Error("操作已取消。"));
        return;
      }
      resolvePromise({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        timedOut,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    });
  });
}

export function extractJsonFromStdout(rawStdout: string): unknown {
  const cleaned = rawStdout.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return undefined;

  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    // Fall back to balanced outer JSON extraction if a notice preceded stdout.
  }

  const start = cleaned.search(/[\[{]/);
  if (start < 0) return undefined;
  const open = cleaned[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < cleaned.length; index += 1) {
    const ch = cleaned[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth += 1;
    if (ch === close) depth -= 1;
    if (depth === 0) {
      return JSON.parse(cleaned.slice(start, index + 1)) as unknown;
    }
  }

  return undefined;
}

interface ParsedToolOutput {
  ok: boolean;
  tool: string;
  message: string;
  data: unknown;
  diagnostic?: Record<string, unknown>;
}

export function parsePaperSearchToolStdout(
  rawStdout: string,
  expectedTool: string,
): ParsedToolOutput {
  const parsed = extractJsonFromStdout(rawStdout);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `PaperSearch 工具 ${expectedTool} 未返回有效 JSON 输出：${rawStdout.trim().slice(0, 240) || "空输出"}`,
    );
  }
  const obj = parsed as Record<string, unknown>;
  const message = typeof obj.message === "string" ? obj.message : "";
  const rawText = typeof obj.text === "string" ? obj.text : "";
  let data = obj.data;

  if (data === undefined) {
    const sourceText = rawText || message;
    const splitIndex = sourceText.indexOf("\n\n");
    const candidateBlock = splitIndex >= 0 ? sourceText.slice(splitIndex + 2) : sourceText;
    try {
      data = extractJsonFromStdout(candidateBlock);
    } catch {
      data = undefined;
    }
  }

  const diagnostic =
    obj.diagnostic && typeof obj.diagnostic === "object" && !Array.isArray(obj.diagnostic)
      ? (obj.diagnostic as Record<string, unknown>)
      : undefined;

  if (obj.ok === false && typeof obj.error === "string" && data === undefined && !message) {
    return {
      ok: false,
      tool: typeof obj.tool === "string" ? obj.tool : expectedTool,
      message: obj.error,
      data: undefined,
      ...(diagnostic ? { diagnostic } : {}),
    };
  }

  return {
    ok: obj.ok !== false,
    tool: typeof obj.tool === "string" ? obj.tool : expectedTool,
    message,
    data,
    ...(diagnostic ? { diagnostic } : {}),
  };
}

function buildCategorizedConfigEntries(
  rawEntries: ReadonlyArray<Record<string, unknown>>,
): PaperSearchConfigEntry[] {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const entry of rawEntries) {
    const key = typeof entry.key === "string" ? entry.key.trim() : "";
    if (key && !INTERNAL_HIDDEN_CONFIG_KEYS.has(key)) {
      byKey.set(key, entry);
    }
  }

  const orderedKeys = [
    ...DISPLAY_CONFIG_KEY_ORDER,
    ...Array.from(byKey.keys()).filter((key) => !DISPLAY_CONFIG_KEY_ORDER.includes(key)),
  ];

  const seen = new Set<string>();
  const result: PaperSearchConfigEntry[] = [];

  for (const key of orderedKeys) {
    if (seen.has(key) || INTERNAL_HIDDEN_CONFIG_KEYS.has(key)) continue;
    seen.add(key);

    const raw = byKey.get(key);
    const meta = CONFIG_KEY_METADATA[key];
    const configured = Boolean(raw?.configured);
    const source = typeof raw?.source === "string" ? raw.source : "missing";
    const rawVal = typeof raw?.value === "string" ? raw.value : "";
    const maskedValue = configured ? maskSecretValue(key, rawVal) : "";

    result.push({
      key,
      configured,
      source,
      maskedValue,
      category: meta?.category ?? "general",
      label: meta?.label ?? key,
      description: meta?.description ?? `PaperSearch 配置项 ${key}`,
      testable: meta?.testable ?? TESTABLE_CONFIG_KEYS.has(key),
      ...(meta?.signupUrl ? { signupUrl: meta.signupUrl } : {}),
    });
  }

  return result;
}

function parseJatsSupplementaryMaterials(
  xmlText: string,
): Array<{ href: string; label: string; mimeType?: string }> {
  const items: Array<{ href: string; label: string; mimeType?: string }> = [];
  const seenHrefs = new Set<string>();

  const decodeEntities = (input: string): string =>
    input
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();

  const blockRegex = /<supplementary-material\b([^>]*)>([\s\S]*?)<\/supplementary-material>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xmlText)) !== null) {
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";

    const mediaTag = /<media\b([^>]*?)\/?>/i.exec(inner)?.[1] ?? "";
    const hrefMatch =
      /\bxlink:href\s*=\s*["']([^"']+)["']/i.exec(mediaTag) ??
      /\bxlink:href\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const href = hrefMatch?.[1]?.trim();
    if (!href || seenHrefs.has(href)) continue;
    seenHrefs.add(href);

    const mimeMain =
      /\bmimetype\s*=\s*["']([^"']+)["']/i.exec(mediaTag)?.[1] ??
      /\bmimetype\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    const mimeSub =
      /\bmime-subtype\s*=\s*["']([^"']+)["']/i.exec(mediaTag)?.[1] ??
      /\bmime-subtype\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    const mimeType =
      mimeMain && mimeSub
        ? `${mimeMain}/${mimeSub}`
        : /\.pdf$/i.test(href)
          ? "application/pdf"
          : undefined;

    const labelTag = /<label\b[^>]*>([\s\S]*?)<\/label>/i.exec(inner)?.[1];
    const captionTag = /<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(inner)?.[1];
    const cleanLabel = labelTag ? decodeEntities(labelTag) : "";
    const cleanCaption = captionTag ? decodeEntities(captionTag) : "";
    const combinedLabel =
      cleanLabel && cleanCaption && !cleanCaption.startsWith(cleanLabel)
        ? `${cleanLabel}: ${cleanCaption}`
        : cleanCaption || cleanLabel || basename(href);

    items.push({
      href,
      label: combinedLabel.slice(0, 240),
      ...(mimeType ? { mimeType } : {}),
    });
  }

  return items;
}

function sanitizeFilename(rawName: string): string {
  const base = basename(rawName.trim() || "supplement.bin")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_")
    .replace(/[. ]+$/g, "");
  return base || "supplement.bin";
}

export interface SinglePaperDownloadArgs {
  source?: string;
  paperId?: string;
  pmcid?: string;
  cnkiId?: string;
  doi?: string;
  title?: string;
  journal?: string;
  savePath?: string;
  folderName?: string;
  school?: string;
  includeSupplements?: boolean;
  useEntitledAccess?: boolean;
  useSciHub?: boolean;
  batch?: {
    id: string;
    index: number;
    total: number;
    done?: number;
    succeeded?: number;
    failed?: number;
  };
}

export interface SinglePaperDownloadOutcome {
  ok: boolean;
  pdfPath?: string;
  isPreprint?: boolean;
  supplements: LiteratureSupplementItem[];
  attempts: LiteratureDownloadAttempt[];
  failureClass?: "no_access" | "needs_user" | "external" | "unsupported" | "unknown";
  reviewNote?: string;
  runLogDir?: string;
  error?: string;
}

export interface PaperSearchAdapterOptions {
  runner?: PaperSearchCommandRunner;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

export class PaperSearchAdapter {
  private readonly runner: PaperSearchCommandRunner;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomRunner: boolean;
  private readonly hasCustomFetch: boolean;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly logs: PaperSearchLogEntry[] = [];
  private readonly activeControllers = new Set<AbortController>();

  constructor(options: PaperSearchAdapterOptions = {}) {
    this.hasCustomRunner = Boolean(options.runner);
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.runner = options.runner ?? defaultSpawnRunner;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
  }

  private hasCliAvailable(settings: LiteratureAdapterSettings): boolean {
    if (this.hasCustomRunner) return true;
    return resolvePaperSearchRuntime(settings.customCliPath, this.env, this.platform).installed;
  }

  private federatedFetch(): typeof fetch | undefined {
    return this.hasCustomFetch ? this.fetchImpl : undefined;
  }

  getRecentLogs(): PaperSearchLogEntry[] {
    return [...this.logs];
  }

  dispose(): void {
    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
  }

  private pushLog(entry: Omit<PaperSearchLogEntry, "id" | "at">, secrets: readonly string[] = []): void {
    const next: PaperSearchLogEntry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      command: scrubSecretsFromLogText(entry.command, secrets),
      durationMs: entry.durationMs,
      ok: entry.ok,
      summary: scrubSecretsFromLogText(entry.summary, secrets).slice(0, 320),
    };
    this.logs.unshift(next);
    if (this.logs.length > MAX_LOG_ENTRIES) {
      this.logs.length = MAX_LOG_ENTRIES;
    }
  }

  private buildChildEnv(useElectronRunAsNode: boolean): NodeJS.ProcessEnv {
    const childEnv: NodeJS.ProcessEnv = {
      ...this.env,
      CI: "1",
      PAPER_SEARCH_UPDATE_NOTIFY: "false",
    };
    if (useElectronRunAsNode) {
      childEnv.ELECTRON_RUN_AS_NODE = "1";
    } else {
      delete childEnv.ELECTRON_RUN_AS_NODE;
    }
    return childEnv;
  }

  private assertRuntime(settings: LiteratureAdapterSettings): ResolvedPaperSearchRuntime {
    const runtime = resolvePaperSearchRuntime(settings.customCliPath, this.env, this.platform);
    if (!runtime.installed || !runtime.executable) {
      throw new Error(
        "未检测到 PaperSearch CLI（v0.9.1）。请前往 Literature Settings 一键安装或选择自定义 CLI 路径。",
      );
    }
    return runtime;
  }

  private async runCli(
    settings: LiteratureAdapterSettings,
    cliArgs: string[],
    options: {
      timeoutMs?: number;
      signal?: AbortSignal;
      secrets?: readonly string[];
      displayArgs?: string[];
    } = {},
  ): Promise<SpawnExecutionResult> {
    const runtime = this.assertRuntime(settings);
    const fullArgs = runtime.entryScript ? [runtime.entryScript, ...cliArgs] : cliArgs;
    const displayCommand = `paper-search ${(options.displayArgs ?? cliArgs).join(" ")}`;
    const timeoutMs =
      options.timeoutMs ?? Math.max(15, settings.timeoutSec || 90) * 1_000;

    const controller = new AbortController();
    this.activeControllers.add(controller);
    const forwardAbort = () => controller.abort();
    options.signal?.addEventListener("abort", forwardAbort, { once: true });

    try {
      const result = await this.runner({
        executable: runtime.executable!,
        args: fullArgs,
        env: this.buildChildEnv(runtime.useElectronRunAsNode),
        timeoutMs,
        signal: controller.signal,
        displayCommand: scrubSecretsFromLogText(displayCommand, options.secrets),
      });

      const ok = !result.timedOut && (result.exitCode === 0 || result.exitCode === null);
      const firstStdoutLine =
        result.stdout
          .trim()
          .split(/\r?\n/)
          .find((line) => line.trim()) ?? "";
      const summary = result.timedOut
        ? `执行超时（>${Math.round(timeoutMs / 1000)}s）`
        : ok
          ? firstStdoutLine.slice(0, 220) || "完成"
          : (result.stderr.trim() || firstStdoutLine || `退出码 ${result.exitCode}`).slice(0, 220);

      this.pushLog(
        {
          command: displayCommand,
          durationMs: result.durationMs,
          ok,
          summary,
        },
        options.secrets,
      );
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.pushLog(
        {
          command: displayCommand,
          durationMs: 0,
          ok: false,
          summary: message,
        },
        options.secrets,
      );
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", forwardAbort);
      this.activeControllers.delete(controller);
    }
  }

  /**
   * Executes `paper-search run <toolName> --json-args @<tempFile>`, writing UTF-8 JSON
   * without BOM to `tmpdir()` and always deleting the temp file in `finally`.
   */
  async runTool(
    settings: LiteratureAdapterSettings,
    toolName: string,
    args: Record<string, unknown>,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<ParsedToolOutput> {
    if (!/^[a-z0-9_]{2,64}$/.test(toolName)) {
      throw new Error(`非法的 PaperSearch 工具名：${toolName}`);
    }
    const tempPath = join(tmpdir(), `illuminate-ps-${randomUUID()}.json`);
    const jsonPayload = JSON.stringify(args);
    await writeFile(tempPath, Buffer.from(jsonPayload, "utf8"));

    try {
      const execResult = await this.runCli(
        settings,
        ["run", toolName, "--json-args", `@${tempPath}`],
        {
          timeoutMs: options.timeoutMs,
          signal: options.signal,
          displayArgs: ["run", toolName, "--json-args", "@<temp.json>"],
        },
      );
      if (execResult.timedOut) {
        throw new Error(`PaperSearch 工具 ${toolName} 执行超时。`);
      }
      if (!execResult.stdout.trim()) {
        throw new Error(
          `PaperSearch 工具 ${toolName} 执行失败：${execResult.stderr.trim() || `退出码 ${execResult.exitCode}`}`,
        );
      }
      return parsePaperSearchToolStdout(execResult.stdout, toolName);
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }

  private async runDirectExecutable(
    executable: string,
    args: string[],
    displayCommand: string,
    timeoutMs = 20_000,
  ): Promise<SpawnExecutionResult> {
    if (!isAbsolute(executable) || !existsSync(executable)) {
      throw new Error("指定的桌面扩展可执行文件不存在。");
    }
    const controller = new AbortController();
    this.activeControllers.add(controller);
    try {
      const result = await this.runner({
        executable,
        args,
        env: { ...this.env },
        timeoutMs,
        signal: controller.signal,
        displayCommand,
      });
      this.pushLog({
        command: displayCommand,
        durationMs: result.durationMs,
        ok: !result.timedOut && result.exitCode === 0,
        summary:
          result.stdout.trim().slice(0, 200) ||
          result.stderr.trim().slice(0, 200) ||
          `退出码 ${result.exitCode}`,
      });
      return result;
    } finally {
      this.activeControllers.delete(controller);
    }
  }

  async inspectEnvironment(
    adapterSettings: LiteratureAdapterSettings,
    options?: { validateKeys?: boolean },
  ): Promise<PaperSearchEnvironmentStatus> {
    const checkedAt = new Date().toISOString();
    const nodeRuntime = resolveNodeRuntime(this.env, this.platform);
    const psRuntime = resolvePaperSearchRuntime(
      adapterSettings.customCliPath,
      this.env,
      this.platform,
    );
    const browserDetected = detectInstalledBrowser(this.env, this.platform);
    const zoteroExe = detectZoteroExecutable(this.env, this.platform);

    const defaultZotero: LiteratureZoteroStatus = {
      ok: false,
      installed: Boolean(zoteroExe),
      ...(zoteroExe ? { executablePath: zoteroExe } : {}),
      running: false,
      version: "",
      read: false,
      write: "unknown",
      supplements: true,
      easyscholar: false,
      metrics: {
        on: false,
        fields: { impact: "extra", zone: "extra", citations: "extra" },
      },
    };

    const defaultSchool: PaperSearchSchoolStatus = {
      installed: false,
      complete: false,
      enabled: false,
      upToDate: false,
      executable: "",
      ...(browserDetected ? { browserInfo: browserDetected } : {}),
      notes: [],
    };

    if (!psRuntime.installed) {
      return {
        installed: false,
        testedVersion: PAPERSEARCH_TESTED_VERSION,
        testedCommit: PAPERSEARCH_TESTED_COMMIT,
        nodeExecutable: nodeRuntime.executable,
        nodeVersion: process.version,
        ...(browserDetected ? { browserDetected } : {}),
        adapterSettings,
        school: defaultSchool,
        zotero: defaultZotero,
        platforms: [],
        configEntries: buildCategorizedConfigEntries([]),
        toolsCount: 0,
        tools: [],
        recentLogs: this.getRecentLogs(),
        checkedAt,
      };
    }

    const validateArgs = options?.validateKeys ? ["--validate"] : [];
    const [versionRes, doctorRes, statusRes, schoolRes, zoteroRes, toolsRes] =
      await Promise.allSettled([
        this.runCli(adapterSettings, ["--version"], { timeoutMs: 15_000 }),
        this.runCli(adapterSettings, ["doctor", ...validateArgs], { timeoutMs: 30_000 }),
        this.runCli(adapterSettings, ["status", ...validateArgs], { timeoutMs: 30_000 }),
        this.runCli(adapterSettings, ["school", "status"], { timeoutMs: 20_000 }),
        this.runCli(adapterSettings, ["zotero"], { timeoutMs: 15_000 }),
        this.runCli(adapterSettings, ["tools"], { timeoutMs: 15_000 }),
      ]);

    let version: string | undefined;
    if (versionRes.status === "fulfilled" && versionRes.value.stdout.trim()) {
      const rawVer = versionRes.value.stdout.trim();
      const parsedVer = (() => {
        try {
          return extractJsonFromStdout(rawVer);
        } catch {
          return undefined;
        }
      })();
      version =
        typeof parsedVer === "string"
          ? parsedVer.trim()
          : rawVer.split(/\r?\n/)[0]?.replace(/^["']|["']$/g, "").trim();
    }

    const doctorObj =
      doctorRes.status === "fulfilled"
        ? (this.safeParseObject(doctorRes.value.stdout) ?? {})
        : {};
    const statusObj =
      statusRes.status === "fulfilled"
        ? (this.safeParseObject(statusRes.value.stdout) ?? {})
        : {};
    const schoolObj =
      schoolRes.status === "fulfilled"
        ? (this.safeParseObject(schoolRes.value.stdout) ?? {})
        : {};
    const zoteroObj =
      zoteroRes.status === "fulfilled"
        ? (this.safeParseObject(zoteroRes.value.stdout) ?? {})
        : {};
    const toolsObj =
      toolsRes.status === "fulfilled"
        ? (this.safeParseObject(toolsRes.value.stdout) ?? {})
        : {};

    const configBlock =
      doctorObj.config && typeof doctorObj.config === "object" && !Array.isArray(doctorObj.config)
        ? (doctorObj.config as Record<string, unknown>)
        : {};
    const configPath = typeof configBlock.path === "string" ? configBlock.path : undefined;
    const rawConfigEntries = Array.isArray(configBlock.entries)
      ? (configBlock.entries as Array<Record<string, unknown>>)
      : [];
    const configEntries = buildCategorizedConfigEntries(rawConfigEntries);

    const platforms = this.extractPlatformsFromStatus(
      Object.keys(statusObj).length > 0 ? statusObj : doctorObj.platformStatus,
    );

    const schoolStatus = await this.buildSchoolStatus(
      schoolObj,
      doctorObj.school,
      browserDetected,
    );

    const zoteroStatus = this.normalizeZoteroStatus(zoteroObj, zoteroExe);

    const rawTools = Array.isArray(toolsObj.tools) ? toolsObj.tools : [];
    const tools = rawTools
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        name: String(item.name ?? ""),
        description: String(item.description ?? ""),
      }))
      .filter((item) => Boolean(item.name));

    return {
      installed: true,
      ...(version ? { version } : {}),
      testedVersion: PAPERSEARCH_TESTED_VERSION,
      testedCommit: PAPERSEARCH_TESTED_COMMIT,
      ...(psRuntime.cliPath ? { cliPath: psRuntime.cliPath } : {}),
      ...(psRuntime.entryScript ? { resolvedEntryScript: psRuntime.entryScript } : {}),
      nodeExecutable: nodeRuntime.executable,
      nodeVersion: process.version,
      ...(browserDetected ? { browserDetected } : {}),
      ...(configPath ? { configPath } : {}),
      adapterSettings,
      school: schoolStatus,
      zotero: zoteroStatus,
      platforms,
      configEntries,
      toolsCount: tools.length,
      tools,
      recentLogs: this.getRecentLogs(),
      checkedAt,
    };
  }

  private safeParseObject(stdout: string): Record<string, unknown> | undefined {
    try {
      const parsed = extractJsonFromStdout(stdout);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  private extractPlatformsFromStatus(rawStatusPayload: unknown): PaperSearchPlatformStatus[] {
    if (!rawStatusPayload || typeof rawStatusPayload !== "object") return [];
    const wrapper = rawStatusPayload as Record<string, unknown>;
    let data = wrapper.data;
    if (data === undefined && typeof wrapper.message === "string") {
      try {
        data = extractJsonFromStdout(wrapper.message);
      } catch {
        data = undefined;
      }
    }
    const listCandidate = Array.isArray(data)
      ? data
      : data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).platforms)
        ? ((data as Record<string, unknown>).platforms as unknown[])
        : Array.isArray(wrapper.platforms)
          ? (wrapper.platforms as unknown[])
          : [];

    const platforms: PaperSearchPlatformStatus[] = [];
    for (const entry of listCandidate) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Record<string, unknown>;
      const caps =
        obj.capabilities && typeof obj.capabilities === "object" && !Array.isArray(obj.capabilities)
          ? (obj.capabilities as Record<string, unknown>)
          : {};
      const platform = String(obj.platform ?? obj.id ?? obj.name ?? "").trim();
      if (!platform) continue;
      platforms.push({
        platform,
        baseUrl: String(obj.baseUrl ?? obj.base_url ?? ""),
        apiKeyStatus: String(obj.apiKeyStatus ?? obj.api_key_status ?? "not_required"),
        capabilities: {
          search: caps.search !== false,
          download: Boolean(caps.download),
          fullText: Boolean(caps.fullText ?? caps.full_text),
          citations: Boolean(caps.citations),
          requiresApiKey: Boolean(caps.requiresApiKey ?? caps.requires_api_key),
          supportedOptions: Array.isArray(caps.supportedOptions)
            ? caps.supportedOptions.map((item) => String(item))
            : [],
        },
      });
    }
    return platforms;
  }

  private async buildSchoolStatus(
    schoolObj: Record<string, unknown>,
    doctorSchool: unknown,
    browserDetected?: string,
  ): Promise<PaperSearchSchoolStatus> {
    const fallback =
      doctorSchool && typeof doctorSchool === "object" && !Array.isArray(doctorSchool)
        ? (doctorSchool as Record<string, unknown>)
        : {};
    const executable = String(
      schoolObj.executable ??
        (schoolObj.record && typeof schoolObj.record === "object"
          ? (schoolObj.record as Record<string, unknown>).executable
          : "") ??
        "",
    ).trim();
    const notes = Array.isArray(schoolObj.notes)
      ? schoolObj.notes.map((n) => String(n))
      : Array.isArray(fallback.notes)
        ? fallback.notes.map((n) => String(n))
        : [];

    const status: PaperSearchSchoolStatus = {
      installed: Boolean(schoolObj.installed ?? fallback.installed),
      complete: Boolean(schoolObj.complete ?? fallback.complete),
      enabled: Boolean(schoolObj.enabled ?? fallback.enabled),
      upToDate: Boolean(schoolObj.upToDate ?? fallback.upToDate),
      executable,
      ...(typeof schoolObj.root === "string" ? { root: schoolObj.root } : {}),
      ...(browserDetected ? { browserInfo: browserDetected } : {}),
      notes,
    };

    if (executable && isAbsolute(executable) && existsSync(executable)) {
      try {
        const checkRes = await this.runDirectExecutable(
          executable,
          ["setup", "--check"],
          "paper-search-school setup --check",
          15_000,
        );
        const checkObj = this.safeParseObject(checkRes.stdout);
        const settings =
          checkObj?.settings && typeof checkObj.settings === "object" && !Array.isArray(checkObj.settings)
            ? (checkObj.settings as Record<string, unknown>)
            : undefined;
        if (settings) {
          if (typeof settings.federation === "string" && settings.federation) {
            status.federation = settings.federation;
          }
          if (typeof settings.federation_name === "string" && settings.federation_name) {
            status.federationName = settings.federation_name;
          }
          if (typeof settings.carsi_enabled === "boolean") {
            status.carsiEnabled = settings.carsi_enabled;
          }
          if (typeof settings.school_name === "string" && settings.school_name) {
            status.schoolName = settings.school_name;
          }
          if (typeof settings.school_name_en === "string" && settings.school_name_en) {
            status.schoolNameEn = settings.school_name_en;
          }
          if (typeof settings.idp_entity_id === "string" && settings.idp_entity_id) {
            status.idpEntityId = settings.idp_entity_id;
          }
          if (Array.isArray(settings.saved_schools)) {
            status.savedSchools = settings.saved_schools
              .map((item) => String(item).trim())
              .filter(Boolean);
          }
        }
        if (checkObj?.browser && typeof checkObj.browser === "object") {
          const browser = checkObj.browser as Record<string, unknown>;
          if (typeof browser.browser === "string" && browser.browser) {
            status.browserInfo = `${browser.browser} ${String(browser.version ?? "")}`.trim();
          }
        }
      } catch {
        // Keep base school status even if check command fails.
      }
    }

    return status;
  }

  private normalizeZoteroStatus(
    zoteroObj: Record<string, unknown>,
    detectedExecutable?: string,
  ): LiteratureZoteroStatus {
    const rawWrite = zoteroObj.write;
    const write: LiteratureZoteroStatus["write"] =
      rawWrite === "allowed" || rawWrite === "yes" || rawWrite === true
        ? "yes"
        : rawWrite === "none" || rawWrite === "old" || rawWrite === "no" || rawWrite === false
          ? "no"
          : "unknown";

    const rawMetrics =
      zoteroObj.metrics && typeof zoteroObj.metrics === "object" && !Array.isArray(zoteroObj.metrics)
        ? (zoteroObj.metrics as Record<string, unknown>)
        : {};
    const rawFields =
      rawMetrics.fields && typeof rawMetrics.fields === "object" && !Array.isArray(rawMetrics.fields)
        ? (rawMetrics.fields as Record<string, unknown>)
        : {};

    const running = Boolean(zoteroObj.running);
    const installed = Boolean(detectedExecutable) || running;

    return {
      ok: Boolean(zoteroObj.ok) && running && Boolean(zoteroObj.read),
      installed,
      ...(detectedExecutable ? { executablePath: detectedExecutable } : {}),
      running,
      version: typeof zoteroObj.version === "string" ? zoteroObj.version : "",
      read: Boolean(zoteroObj.read),
      write,
      supplements: zoteroObj.supplements !== false,
      easyscholar: Boolean(zoteroObj.easyscholar),
      metrics: {
        on: Boolean(rawMetrics.on),
        ...(typeof rawMetrics.zone === "string" ? { zone: rawMetrics.zone } : {}),
        fields: {
          impact: typeof rawFields.impact === "string" ? rawFields.impact : "extra",
          zone: typeof rawFields.zone === "string" ? rawFields.zone : "extra",
          citations: typeof rawFields.citations === "string" ? rawFields.citations : "extra",
        },
      },
      ...(typeof zoteroObj.code === "string" ? { code: zoteroObj.code } : {}),
      ...(typeof zoteroObj.next === "string" ? { next: zoteroObj.next } : {}),
    };
  }

  private assertAllowedConfigKey(key: string): string {
    const normalized = key.trim().toUpperCase();
    if (!ALLOWED_PAPERSEARCH_CONFIG_KEYS.has(normalized)) {
      throw new Error(`不允许写入未知或受保护的 PaperSearch 配置键：${key}`);
    }
    return normalized;
  }

  async setConfigKey(
    settings: LiteratureAdapterSettings,
    key: string,
    value: string,
  ): Promise<void> {
    const safeKey = this.assertAllowedConfigKey(key);
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error("配置值不能为空；如需清除请使用清除操作。");
    }
    if (/[\u0000\r\n]/.test(trimmed)) {
      throw new Error("配置值不能包含换行符或空字符。");
    }
    const isSecret = isSensitiveConfigKey(safeKey);
    const res = await this.runCli(settings, ["config", "set", safeKey, trimmed], {
      timeoutMs: 15_000,
      secrets: isSecret ? [trimmed] : [],
      displayArgs: ["config", "set", safeKey, isSecret ? "***" : trimmed],
    });
    if (res.exitCode !== 0 && res.exitCode !== null) {
      throw new Error(
        `保存配置 ${safeKey} 失败：${scrubSecretsFromLogText(res.stderr || res.stdout, [trimmed]).slice(0, 200)}`,
      );
    }
  }

  async unsetConfigKey(settings: LiteratureAdapterSettings, key: string): Promise<void> {
    const safeKey = this.assertAllowedConfigKey(key);
    const res = await this.runCli(settings, ["config", "unset", safeKey], {
      timeoutMs: 15_000,
    });
    if (res.exitCode !== 0 && res.exitCode !== null) {
      throw new Error(`清除配置 ${safeKey} 失败：${(res.stderr || res.stdout).slice(0, 200)}`);
    }
  }

  async testConfigKey(
    settings: LiteratureAdapterSettings,
    key?: string,
  ): Promise<PaperSearchKeyTestResult[]> {
    const cliArgs = ["config", "test"];
    if (key?.trim()) {
      const safeKey = this.assertAllowedConfigKey(key);
      if (!TESTABLE_CONFIG_KEYS.has(safeKey)) {
        throw new Error(`配置项 ${safeKey} 不支持在线连通性测试。`);
      }
      cliArgs.push(safeKey);
    }

    const res = await this.runCli(settings, cliArgs, { timeoutMs: 25_000 });
    const parsed = this.safeParseObject(res.stdout);
    if (!parsed) {
      throw new Error(
        `API Key 连接测试失败：${(res.stderr || res.stdout).trim().slice(0, 220) || "无响应"}`,
      );
    }

    if (Array.isArray(parsed.results)) {
      return parsed.results
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const status = String(item.status ?? "unknown");
          return {
            key: String(item.key ?? ""),
            ok: status === "valid",
            status,
            message: String(item.message ?? ""),
          };
        });
    }

    if (typeof parsed.key === "string") {
      const status = String(parsed.status ?? (parsed.ok ? "valid" : "invalid"));
      return [
        {
          key: parsed.key,
          ok: status === "valid",
          status,
          message: String(parsed.message ?? ""),
        },
      ];
    }

    return [];
  }

  private async isConfigKeyConfigured(
    settings: LiteratureAdapterSettings,
    key: string,
  ): Promise<boolean> {
    if (this.env[key]?.trim()) return true;
    const res = await this.runCli(settings, ["config", "get", key], { timeoutMs: 10_000 });
    const parsed = this.safeParseObject(res.stdout);
    return Boolean(parsed?.configured);
  }

  async checkUpdates(settings: LiteratureAdapterSettings): Promise<{
    current: string;
    latest?: string | null;
    hasUpdate: boolean;
    notes: string;
  }> {
    const [checkRes, notesRes] = await Promise.allSettled([
      this.runCli(settings, ["update", "check"], { timeoutMs: 20_000 }),
      this.runCli(settings, ["update", "notes", "--format", "text"], { timeoutMs: 20_000 }),
    ]);

    const checkObj =
      checkRes.status === "fulfilled" ? this.safeParseObject(checkRes.value.stdout) : undefined;
    const current = String(
      checkObj?.currentVersion ?? checkObj?.current ?? PAPERSEARCH_TESTED_VERSION,
    );
    const latest =
      typeof checkObj?.latestVersion === "string"
        ? checkObj.latestVersion
        : typeof checkObj?.latest === "string"
          ? checkObj.latest
          : null;
    const hasUpdate = Boolean(checkObj?.updateAvailable ?? checkObj?.update);
    const notes =
      notesRes.status === "fulfilled" && notesRes.value.exitCode === 0
        ? notesRes.value.stdout.trim()
        : typeof checkObj?.message === "string"
          ? checkObj.message
          : "";

    return { current, latest, hasUpdate, notes };
  }

  async installOrUpdateCli(
    settings: LiteratureAdapterSettings,
    action: "install" | "update",
  ): Promise<{ ok: boolean; version?: string; message: string }> {
    const existingRuntime = resolvePaperSearchRuntime(
      settings.customCliPath,
      this.env,
      this.platform,
    );

    if (action === "update" && existingRuntime.installed) {
      const updateRes = await this.runCli(settings, ["update", "install"], {
        timeoutMs: 180_000,
      });
      const parsed = this.safeParseObject(updateRes.stdout);
      if (updateRes.exitCode === 0 || parsed?.ok === true) {
        const verRes = await this.runCli(settings, ["--version"], { timeoutMs: 15_000 }).catch(
          () => undefined,
        );
        const version = verRes?.stdout.trim().split(/\r?\n/)[0]?.replace(/^["']|["']$/g, "");
        return {
          ok: true,
          ...(version ? { version } : {}),
          message:
            typeof parsed?.message === "string"
              ? parsed.message
              : `PaperSearch CLI 已更新${version ? `至 v${version}` : ""}。`,
        };
      }
    }

    const npmRuntime = resolveNpmCliInvocation(this.env, this.platform);
    if (!npmRuntime) {
      return {
        ok: false,
        message:
          "未在系统 PATH 中找到 Node.js / npm。请先安装 Node.js 20+ 或在终端执行 npm install -g papersearch@latest。",
      };
    }

    const displayCommand = "npm install -g papersearch@latest";
    const installRes = await this.runner({
      executable: npmRuntime.executable,
      args: [...npmRuntime.prefixArgs, "install", "-g", "papersearch@latest"],
      env: this.buildChildEnv(npmRuntime.useElectronRunAsNode),
      timeoutMs: 180_000,
      displayCommand,
    });
    const ok = !installRes.timedOut && installRes.exitCode === 0;
    this.pushLog({
      command: displayCommand,
      durationMs: installRes.durationMs,
      ok,
      summary: ok
        ? "npm install -g papersearch@latest 成功"
        : (installRes.stderr || installRes.stdout).trim().slice(0, 200),
    });

    if (!ok) {
      return {
        ok: false,
        message: `安装/升级 PaperSearch 失败：${(installRes.stderr || installRes.stdout).trim().slice(0, 260)}`,
      };
    }

    const refreshed = resolvePaperSearchRuntime(settings.customCliPath, this.env, this.platform);
    let version: string | undefined;
    if (refreshed.installed) {
      const verRes = await this.runCli(settings, ["--version"], { timeoutMs: 15_000 }).catch(
        () => undefined,
      );
      version = verRes?.stdout.trim().split(/\r?\n/)[0]?.replace(/^["']|["']$/g, "");
    }

    return {
      ok: true,
      ...(version ? { version } : {}),
      message: `PaperSearch CLI 已就绪${version ? `（v${version}）` : ""}。`,
    };
  }

  async installSchoolExtension(
    settings: LiteratureAdapterSettings,
    options?: { force?: boolean },
  ): Promise<{ ok: boolean; message: string }> {
    const args = ["school", "install", "--yes", "--skip-school"];
    if (options?.force) args.push("--force");
    const res = await this.runCli(settings, args, { timeoutMs: 300_000 });
    const parsed = this.safeParseObject(res.stdout);
    const ok =
      !res.timedOut &&
      (parsed?.ok === true || (res.exitCode === 0 && parsed?.ok !== false));
    const message =
      typeof parsed?.error === "string"
        ? `${parsed.error}${typeof parsed.hint === "string" ? `（${parsed.hint}）` : ""}`
        : ok
          ? "PaperSearch 学校订阅桌面扩展安装完成。现在可在下方保存高校 CARSI / 机构联盟配置。"
          : (res.stderr || res.stdout).trim().slice(0, 260) || "桌面扩展安装未完成。";
    return { ok, message };
  }

  private async resolveInstalledSchoolExecutable(
    settings: LiteratureAdapterSettings,
  ): Promise<string | undefined> {
    const res = await this.runCli(settings, ["school", "status"], { timeoutMs: 15_000 });
    const parsed = this.safeParseObject(res.stdout);
    const exe =
      typeof parsed?.executable === "string"
        ? parsed.executable.trim()
        : parsed?.record && typeof parsed.record === "object"
          ? String((parsed.record as Record<string, unknown>).executable ?? "").trim()
          : "";
    if (exe && isAbsolute(exe) && existsSync(exe)) {
      return exe;
    }
    return undefined;
  }

  async configureSchool(
    settings: LiteratureAdapterSettings,
    request: SchoolSetupRequest,
  ): Promise<SchoolSetupResult> {
    const runtime = resolvePaperSearchRuntime(settings.customCliPath, this.env, this.platform);
    if (!runtime.installed) {
      return {
        ok: false,
        code: "cli_not_installed",
        message: "请先安装 PaperSearch CLI，随后安装桌面扩展以配置高校机构认证。",
      };
    }

    const schoolExe = await this.resolveInstalledSchoolExecutable(settings);
    if (!schoolExe) {
      return {
        ok: false,
        code: "school_extension_not_installed",
        message:
          "请先在下方安装 PaperSearch 桌面扩展（paper-search school install），安装后即可一键保存复旦大学 CARSI 或其他高校认证配置。",
      };
    }

    const institution = request.institution.trim();
    if (!institution && !request.carsiOnly) {
      return {
        ok: false,
        code: "missing_institution",
        message: "请输入高校中文名称、英文名称、域名或 SAML EntityID。",
      };
    }

    const args = ["setup"];
    if (request.carsiOnly) args.push("--carsi");
    if (institution) args.push("--institution", institution);
    if (request.alsoName?.trim()) args.push("--also-name", request.alsoName.trim());

    const execRes = await this.runDirectExecutable(
      schoolExe,
      args,
      `paper-search-school ${args.join(" ")}`,
      30_000,
    );
    const parsed = this.safeParseObject(execRes.stdout);

    if (execRes.exitCode !== 0 || parsed?.error) {
      const code = typeof parsed?.error === "string" ? parsed.error : "school_setup_failed";
      const candidates = Array.isArray(parsed?.candidates)
        ? (parsed.candidates as Array<Record<string, unknown>>).map((c) => ({
            name: String(c.name ?? c.school_name ?? ""),
            ...(typeof c.name_en === "string" ? { name_en: c.name_en } : {}),
            ...(typeof c.federation === "string" ? { federation: c.federation } : {}),
            ...(typeof c.domain === "string" ? { domain: c.domain } : {}),
            ...(typeof c.entity_id === "string" ? { entity_id: c.entity_id } : {}),
          }))
        : undefined;
      return {
        ok: false,
        code,
        message:
          typeof parsed?.hint === "string"
            ? `${code}：${parsed.hint}`
            : (execRes.stderr || execRes.stdout).trim().slice(0, 260) || "高校机构认证配置未成功。",
        ...(candidates?.length ? { candidates } : {}),
      };
    }

    if (request.enableSchoolDownload !== false) {
      await this.setConfigKey(settings, "PAPER_SEARCH_SCHOOL_ENABLED", "true");
    }

    const summary =
      parsed?.settings && typeof parsed.settings === "object" && !Array.isArray(parsed.settings)
        ? (parsed.settings as Record<string, unknown>)
        : {};
    const schoolName =
      typeof summary.school_name === "string" && summary.school_name
        ? summary.school_name
        : institution;
    const schoolNameEn =
      typeof summary.school_name_en === "string" && summary.school_name_en
        ? summary.school_name_en
        : undefined;
    const federation =
      typeof summary.federation === "string" && summary.federation
        ? summary.federation
        : request.carsiOnly
          ? "carsi"
          : undefined;
    const entityId =
      typeof summary.idp_entity_id === "string" && summary.idp_entity_id
        ? summary.idp_entity_id
        : undefined;

    return {
      ok: true,
      message: `已保存高校机构认证配置：${schoolName}${federation ? `（${federation.toUpperCase()}）` : ""}。首次下载订阅文献时将在浏览器窗口内由您本人完成学校统一身份认证。`,
      ...(schoolName ? { schoolName } : {}),
      ...(schoolNameEn ? { schoolNameEn } : {}),
      ...(federation ? { federation } : {}),
      ...(entityId ? { entityId } : {}),
    };
  }

  async listCarsiSchools(
    settings: LiteratureAdapterSettings,
    keyword: string,
  ): Promise<Array<{ name: string; name_en?: string; domain?: string; entity_id?: string }>> {
    const schoolExe = await this.resolveInstalledSchoolExecutable(settings);
    if (!schoolExe) {
      throw new Error(
        "请先安装 PaperSearch 桌面扩展（paper-search school install）后再检索 CARSI 成员高校列表。",
      );
    }
    const cleanKeyword = keyword.trim();
    const res = await this.runDirectExecutable(
      schoolExe,
      ["setup", "--list-carsi-schools", cleanKeyword],
      `paper-search-school setup --list-carsi-schools ${cleanKeyword || "<all>"}`,
      25_000,
    );
    const parsed = this.safeParseObject(res.stdout);
    if (!parsed || !Array.isArray(parsed.schools)) {
      return [];
    }
    return parsed.schools
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        name: String(item.name ?? ""),
        ...(typeof item.name_en === "string" && item.name_en ? { name_en: item.name_en } : {}),
        ...(typeof item.domain === "string" && item.domain ? { domain: item.domain } : {}),
        ...(typeof item.entity_id === "string" && item.entity_id
          ? { entity_id: item.entity_id }
          : {}),
      }))
      .filter((item) => Boolean(item.name));
  }

  async testSchoolLogin(
    settings: LiteratureAdapterSettings,
    doi: string,
  ): Promise<{ ok: boolean; state?: string; message: string }> {
    const cleanDoi = cleanDisplayDoi(doi);
    if (!cleanDoi) {
      return {
        ok: false,
        message: "请输入一篇订阅期刊论文的 DOI（例如 10.1016/... 或 10.1021/...）以验证学校登录。",
      };
    }
    const res = await this.runCli(settings, ["school", "login", "--doi", cleanDoi], {
      timeoutMs: 240_000,
    });
    const parsed = this.safeParseObject(res.stdout);
    const ok = Boolean(parsed?.ok ?? res.exitCode === 0);
    const state = typeof parsed?.state === "string" ? parsed.state : undefined;
    const message =
      typeof parsed?.message === "string"
        ? parsed.message
        : typeof parsed?.error === "string"
          ? parsed.error
          : (res.stdout || res.stderr).trim().slice(0, 260) ||
            (ok ? "学校订阅登录验证通过。" : "学校订阅登录验证未完成。");
    return { ok, ...(state ? { state } : {}), message };
  }

  async openExternalSettings(
    settings: LiteratureAdapterSettings,
    page?: string,
  ): Promise<{ ok: boolean; message: string }> {
    const args = ["settings"];
    if (page?.trim()) {
      const target = page.trim();
      if (!ALLOWED_SETTINGS_PAGES.has(target)) {
        throw new Error(`不支持的外部设置页面标识：${target}`);
      }
      args.push(target);
    }
    const res = await this.runCli(settings, args, { timeoutMs: 30_000 });
    const parsed = this.safeParseObject(res.stdout);
    const ok = Boolean(parsed?.ok ?? res.exitCode === 0);
    const message =
      typeof parsed?.error === "string"
        ? parsed.error
        : typeof parsed?.message === "string"
          ? parsed.message
          : ok
            ? "已打开 PaperSearch 桌面设置窗口。"
            : (res.stderr || res.stdout).trim().slice(0, 240);
    return { ok, message };
  }

  async failuresReport(settings: LiteratureAdapterSettings): Promise<string> {
    const res = await this.runCli(settings, ["failures", "--format", "text"], {
      timeoutMs: 20_000,
    });
    const parsed = this.safeParseObject(res.stdout);
    if (parsed && typeof parsed.error === "string") {
      return parsed.error;
    }
    return res.stdout.trim() || res.stderr.trim() || "暂无下载失败诊断记录。";
  }

  async search(
    settings: LiteratureAdapterSettings,
    request: LiteratureSearchRequest,
  ): Promise<LiteratureSearchResponse> {
    const searchedAt = new Date().toISOString();
    const rawQuery = request.query.trim();
    if (!rawQuery) {
      throw new Error("请输入检索词或 DOI。");
    }

    if (!this.hasCliAvailable(settings) && request.mode !== "cnki") {
      const t0 = Date.now();
      const res = await federatedSearchPapers(request, { fetchImpl: this.federatedFetch() });
      this.pushLog({
        command: `federated-search "${rawQuery.slice(0, 80)}"`,
        durationMs: Date.now() - t0,
        ok: true,
        summary: `内置五源并联检索返回 ${res.records.length} 篇去重文献（${res.sourcesUsed.join(", ")}）`,
      });
      return res;
    }

    const extractedDoi = extractDoiQuery(rawQuery);
    const effectiveMode: LiteratureSearchMode =
      request.mode ?? (extractedDoi ? "doi" : "keyword");

    // 1. Exact single-DOI lookup across all authoritative metadata sources
    if (effectiveMode === "doi" || extractedDoi) {
      const targetDoi = cleanDisplayDoi(extractedDoi ?? rawQuery);
      if (!targetDoi) {
        throw new Error("请输入有效的 DOI（例如 10.1038/s41586-023-06792-0）。");
      }
      const toolOut = await this.runTool(settings, "get_paper_by_doi", {
        doi: targetDoi,
        platform: "all",
      });
      const dataObj =
        toolOut.data && typeof toolOut.data === "object" && !Array.isArray(toolOut.data)
          ? (toolOut.data as Record<string, unknown>)
          : {};
      const rawPapers = Array.isArray(dataObj.papers)
        ? (dataObj.papers as Array<Record<string, unknown>>)
        : [];
      const normalized = rawPapers.map((item) => normalizeRawPaperSearchRecord(item));
      const deduped = deduplicateSearchRecords(normalized).map((rec) => ({
        ...rec,
        verified: {
          doiVerified: true,
          verifiedAt: searchedAt,
          verifiedSources: [...rec.sources],
          ...(rec.verified?.doubtful ? { doubtful: true } : {}),
          ...(rec.verified?.note ? { note: rec.verified.note } : {}),
        },
      }));

      const sourcesUsed = Array.isArray(dataObj.sources_used)
        ? dataObj.sources_used.map((s) => String(s))
        : [];
      const sourceCounts: Record<string, number> =
        dataObj.source_results && typeof dataObj.source_results === "object"
          ? Object.fromEntries(
              Object.entries(dataObj.source_results as Record<string, unknown>).map(([k, v]) => [
                k,
                Number(v) || 0,
              ]),
            )
          : {};
      const failedSources = Array.isArray(dataObj.failed_sources)
        ? dataObj.failed_sources.map((s) => String(s))
        : [];
      const errors: Record<string, string> =
        dataObj.errors && typeof dataObj.errors === "object"
          ? Object.fromEntries(
              Object.entries(dataObj.errors as Record<string, unknown>).map(([k, v]) => [
                k,
                String(v),
              ]),
            )
          : {};
      const warnings = Array.isArray(dataObj.warnings)
        ? dataObj.warnings.map((w) => String(w))
        : [];

      return {
        query: rawQuery,
        effectiveQuery: targetDoi,
        mode: "doi",
        sourcesRequested: ["all"],
        sourcesUsed,
        sourceCounts,
        failedSources,
        errors,
        warnings,
        rawTotal: rawPapers.length,
        deduplicatedTotal: deduped.length,
        records: deduped,
        diagnosticSummary: toolOut.message,
        searchedAt,
      };
    }

    // 2. CNKI search (requires desktop school extension & enforces CNKI single-user compliance)
    if (effectiveMode === "cnki") {
      const toolOut = await this.runTool(
        settings,
        "search_cnki",
        {
          query: rawQuery,
          ...(request.cnkiType ? { type: request.cnkiType } : {}),
          ...(request.cnkiDegree ? { degree: request.cnkiDegree } : {}),
          ...(request.yearFrom ? { yearFrom: request.yearFrom } : {}),
          ...(request.yearTo ? { yearTo: request.yearTo } : {}),
          pages: 1,
        },
        { timeoutMs: Math.max(90_000, (settings.timeoutSec || 90) * 1_000) },
      );

      const dataObj =
        toolOut.data && typeof toolOut.data === "object" && !Array.isArray(toolOut.data)
          ? (toolOut.data as Record<string, unknown>)
          : undefined;

      if (!dataObj || dataObj.kind === "failed" || /unavailable/i.test(toolOut.message)) {
        const cnkiError =
          /desktop extension|not installed|not enabled/i.test(toolOut.message) || !dataObj
            ? `中国知网（CNKI）检索需安装并启用 PaperSearch 桌面扩展（请在 Literature Settings → 学校机构认证 中安装并开启）。原始提示：${toolOut.message || "桌面扩展未就绪"}`
            : toolOut.message;
        return {
          query: rawQuery,
          effectiveQuery: rawQuery,
          mode: "cnki",
          sourcesRequested: ["cnki"],
          sourcesUsed: ["cnki"],
          sourceCounts: { cnki: 0 },
          failedSources: ["cnki"],
          errors: { cnki: cnkiError },
          warnings: [cnkiError],
          rawTotal: 0,
          deduplicatedTotal: 0,
          records: [],
          diagnosticSummary: cnkiError,
          searchedAt,
        };
      }

      const rawResults = Array.isArray(dataObj.results)
        ? (dataObj.results as Array<Record<string, unknown>>)
        : [];
      const normalized = rawResults.map((item) => normalizeRawPaperSearchRecord(item, "cnki"));
      const deduped = deduplicateSearchRecords(normalized);

      return {
        query: rawQuery,
        effectiveQuery: rawQuery,
        mode: "cnki",
        sourcesRequested: ["cnki"],
        sourcesUsed: ["cnki"],
        sourceCounts: { cnki: rawResults.length },
        failedSources: [],
        errors: {},
        warnings: [],
        rawTotal: rawResults.length,
        deduplicatedTotal: deduped.length,
        records: deduped,
        diagnosticSummary: toolOut.message,
        searchedAt,
      };
    }

    // 3. Multi-source or single-platform academic metadata search
    const maxResults = Math.min(Math.max(request.maxResults ?? 20, 1), 100);
    const sourcesList =
      request.sources && request.sources.length > 0
        ? request.sources.map((s) => s.trim()).filter(Boolean)
        : settings.defaultSources && settings.defaultSources.length > 0
          ? settings.defaultSources.map((s) => s.trim()).filter(Boolean)
          : ["crossref", "openalex", "pubmed", "europepmc", "arxiv"];

    const authorFilter =
      request.author?.trim() || (effectiveMode === "author" ? rawQuery : undefined);

    const singlePlatform =
      request.platform && request.platform.trim() && request.platform !== "all"
        ? request.platform.trim()
        : undefined;

    const searchArgs: Record<string, unknown> = {
      query: rawQuery,
      maxResults,
      ...(singlePlatform
        ? { platform: singlePlatform }
        : { sources: sourcesList.join(",") }),
      ...(request.year?.trim() ? { year: request.year.trim() } : {}),
      ...(authorFilter ? { author: authorFilter } : {}),
      ...(request.journal?.trim() ? { journal: request.journal.trim() } : {}),
      ...(request.sortBy ? { sortBy: request.sortBy } : {}),
      ...(request.sortOrder ? { sortOrder: request.sortOrder } : {}),
    };

    const toolName =
      singlePlatform && /^[a-z0-9_]+$/.test(singlePlatform) && singlePlatform !== "crossref"
        ? "search_papers"
        : "search_papers";

    const toolOut = await this.runTool(settings, toolName, searchArgs);

    let rawPapers: Array<Record<string, unknown>> = [];
    let sourcesUsed = singlePlatform ? [singlePlatform] : [...sourcesList];
    let sourceCounts: Record<string, number> = {};
    let failedSources: string[] = [];
    let errors: Record<string, string> = {};
    let warnings: string[] = [];
    let rawTotal = 0;

    if (Array.isArray(toolOut.data)) {
      rawPapers = toolOut.data.filter(
        (item): item is Record<string, unknown> => Boolean(item && typeof item === "object"),
      );
      rawTotal = rawPapers.length;
      if (singlePlatform) {
        sourceCounts = { [singlePlatform]: rawPapers.length };
      }
    } else if (toolOut.data && typeof toolOut.data === "object") {
      const obj = toolOut.data as Record<string, unknown>;
      rawPapers = Array.isArray(obj.papers)
        ? obj.papers.filter(
            (item): item is Record<string, unknown> => Boolean(item && typeof item === "object"),
          )
        : [];
      rawTotal = typeof obj.raw_total === "number" ? obj.raw_total : rawPapers.length;
      if (Array.isArray(obj.sources_used)) {
        sourcesUsed = obj.sources_used.map((s) => String(s));
      }
      if (obj.source_results && typeof obj.source_results === "object") {
        sourceCounts = Object.fromEntries(
          Object.entries(obj.source_results as Record<string, unknown>).map(([k, v]) => [
            k,
            Number(v) || 0,
          ]),
        );
      }
      if (Array.isArray(obj.failed_sources)) {
        failedSources = obj.failed_sources.map((s) => String(s));
      }
      if (obj.errors && typeof obj.errors === "object") {
        errors = Object.fromEntries(
          Object.entries(obj.errors as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        );
      }
      if (Array.isArray(obj.warnings)) {
        warnings = obj.warnings.map((w) => String(w));
      }
    }

    let records = deduplicateSearchRecords(
      rawPapers.map((item) => normalizeRawPaperSearchRecord(item, singlePlatform)),
    );

    if (effectiveMode === "title") {
      const needle = rawQuery.toLowerCase();
      records = [...records].sort((a, b) => {
        const aExact = a.title.toLowerCase() === needle ? 2 : a.title.toLowerCase().includes(needle) ? 1 : 0;
        const bExact = b.title.toLowerCase() === needle ? 2 : b.title.toLowerCase().includes(needle) ? 1 : 0;
        return bExact - aExact;
      });
    }

    const shouldVerify = request.verifyDois ?? settings.autoVerifyDoi;
    if (shouldVerify !== false && records.length > 0) {
      const candidateDois = Array.from(
        new Set(
          records
            .map((rec) => cleanDisplayDoi(rec.doi))
            .filter(Boolean),
        ),
      ).slice(0, 25);

      if (candidateDois.length > 0) {
        try {
          const verifiedResult = await this.verifyDois(settings, candidateDois);
          const verifiedByDoi = new Map<string, UnifiedLiteratureRecord>();
          for (const item of verifiedResult.found) {
            const norm = normalizeDoi(item.doi);
            if (norm) verifiedByDoi.set(norm, item);
          }
          const notFoundSet = new Set(verifiedResult.notFound.map((d) => normalizeDoi(d)));

          records = records.map((rec) => {
            const norm = normalizeDoi(rec.doi);
            if (!norm) return rec;
            const rich = verifiedByDoi.get(norm);
            if (rich) {
              return mergeLiteratureRecords(rec, rich, searchedAt);
            }
            if (notFoundSet.has(norm)) {
              return {
                ...rec,
                verified: {
                  doiVerified: false,
                  verifiedAt: verifiedResult.verifiedAt,
                  verifiedSources: [],
                  doubtful: true,
                  note: "该 DOI 未在权威 DOI 注册库中核验到匹配元数据，请谨慎核对。",
                },
              };
            }
            return rec;
          });
        } catch (verifyErr) {
          warnings.push(
            `DOI 批量自动核验未完成：${verifyErr instanceof Error ? verifyErr.message : String(verifyErr)}`,
          );
        }
      }
    }

    return {
      query: rawQuery,
      effectiveQuery: rawQuery,
      mode: effectiveMode,
      sourcesRequested: singlePlatform ? [singlePlatform] : sourcesList,
      sourcesUsed,
      sourceCounts,
      failedSources,
      errors,
      warnings,
      rawTotal,
      deduplicatedTotal: records.length,
      records,
      diagnosticSummary: toolOut.message,
      searchedAt,
    };
  }

  async verifyDois(
    settings: LiteratureAdapterSettings,
    dois: string[],
  ): Promise<LiteratureDoiVerifyResponse> {
    const verifiedAt = new Date().toISOString();
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const raw of dois) {
      const display = cleanDisplayDoi(raw);
      const norm = normalizeDoi(display);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        cleaned.push(display);
      }
      if (cleaned.length >= 100) break;
    }

    if (cleaned.length === 0) {
      return {
        requested: [],
        found: [],
        notFound: [],
        lookupFailed: [],
        verifiedAt,
      };
    }

    if (!this.hasCliAvailable(settings)) {
      return verifyDoisFederated(cleaned, { fetchImpl: this.federatedFetch() });
    }

    const toolOut = await this.runTool(settings, "get_paper_by_doi", {
      dois: cleaned,
      platform: "all",
    });

    const dataObj =
      toolOut.data && typeof toolOut.data === "object" && !Array.isArray(toolOut.data)
        ? (toolOut.data as Record<string, unknown>)
        : {};
    const rawPapers = Array.isArray(dataObj.papers)
      ? (dataObj.papers as Array<Record<string, unknown>>)
      : [];

    const deduped = deduplicateSearchRecords(
      rawPapers.map((item) => normalizeRawPaperSearchRecord(item)),
    ).map((rec) => ({
      ...rec,
      verified: {
        doiVerified: true,
        verifiedAt,
        verifiedSources: [...rec.sources],
        ...(rec.verified?.doubtful ? { doubtful: true } : {}),
        ...(rec.verified?.note ? { note: rec.verified.note } : {}),
      },
    }));

    const notFound = Array.isArray(dataObj.not_found)
      ? dataObj.not_found.map((d) => cleanDisplayDoi(String(d))).filter(Boolean)
      : [];
    const lookupFailed = Array.isArray(dataObj.lookup_failed)
      ? dataObj.lookup_failed.map((d) => cleanDisplayDoi(String(d))).filter(Boolean)
      : [];

    return {
      requested: cleaned,
      found: deduped,
      notFound,
      lookupFailed,
      verifiedAt,
    };
  }

  async snippets(
    settings: LiteratureAdapterSettings,
    request: LiteratureSnippetRequest,
  ): Promise<LiteratureSnippetResponse> {
    const query = request.query.trim();
    if (!query) {
      throw new Error("请输入正文片段检索关键词或科研问题。");
    }

    if (!this.hasCliAvailable(settings)) {
      return searchSnippetsFederated(request, { fetchImpl: this.federatedFetch() });
    }

    const configured = await this.isConfigKeyConfigured(settings, "SEMANTIC_SCHOLAR_API_KEY");
    if (!configured) {
      return {
        query,
        total: 0,
        bodyCount: 0,
        abstractCount: 0,
        titleCount: 0,
        requiresApiKey: true,
        configured: false,
        message:
          "正文片段检索需配置 Semantic Scholar API Key（SEMANTIC_SCHOLAR_API_KEY）。请前往 Literature Settings → API Key 配置后使用。",
        items: [],
      };
    }

    const toolOut = await this.runTool(settings, "search_semantic_snippets", {
      query,
      limit: Math.min(Math.max(request.limit ?? 15, 1), 100),
      ...(request.year?.trim() ? { year: request.year.trim() } : {}),
      ...(request.venue?.trim() ? { venue: request.venue.trim() } : {}),
      ...(request.authors?.trim() ? { authors: request.authors.trim() } : {}),
      ...(request.minCitationCount !== undefined
        ? { minCitationCount: request.minCitationCount }
        : {}),
      ...(request.paperIds?.length ? { paperIds: request.paperIds } : {}),
      ...(request.fieldsOfStudy?.length ? { fieldsOfStudy: request.fieldsOfStudy } : {}),
    });

    const rawItems = Array.isArray(toolOut.data)
      ? toolOut.data.filter(
          (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
        )
      : [];

    let bodyCount = 0;
    let abstractCount = 0;
    let titleCount = 0;

    const items: LiteratureSnippetItem[] = rawItems.map((entry, idx) => {
      const snippetObj =
        entry.snippet && typeof entry.snippet === "object" && !Array.isArray(entry.snippet)
          ? (entry.snippet as Record<string, unknown>)
          : {};
      const paperObj =
        entry.paper && typeof entry.paper === "object" && !Array.isArray(entry.paper)
          ? (entry.paper as Record<string, unknown>)
          : {};

      const rawKind = String(snippetObj.snippetKind ?? "body").toLowerCase();
      const contentKind: SnippetContentKind =
        rawKind === "abstract"
          ? "abstract"
          : rawKind === "title"
            ? "title"
            : "body";

      if (contentKind === "body") bodyCount += 1;
      else if (contentKind === "abstract") abstractCount += 1;
      else titleCount += 1;

      const doi = cleanDisplayDoi(typeof paperObj.doi === "string" ? paperObj.doi : undefined);
      const paperId = String(paperObj.corpusId ?? paperObj.paperId ?? `s2-${idx}`);
      const authors = Array.isArray(paperObj.authors)
        ? paperObj.authors.map((a) => String(a).trim()).filter(Boolean)
        : [];
      const year =
        typeof paperObj.year === "number" && Number.isInteger(paperObj.year)
          ? paperObj.year
          : undefined;
      const journal =
        typeof paperObj.journal === "string" && paperObj.journal.trim()
          ? paperObj.journal.trim()
          : undefined;

      return {
        id: `${paperId}-${idx}`,
        contentKind,
        ...(typeof snippetObj.section === "string" && snippetObj.section.trim()
          ? { section: snippetObj.section.trim() }
          : {}),
        text: String(snippetObj.text ?? "").trim(),
        ...(typeof entry.score === "number" && Number.isFinite(entry.score)
          ? { score: entry.score }
          : {}),
        paper: {
          paperId,
          ...(doi ? { doi } : {}),
          title: String(paperObj.title ?? "Untitled").trim() || "Untitled",
          authors,
          ...(year !== undefined ? { year } : {}),
          ...(journal ? { journal } : {}),
          ...(typeof paperObj.citationCount === "number"
            ? { citationCount: paperObj.citationCount }
            : {}),
          ...(typeof paperObj.url === "string" && paperObj.url ? { url: paperObj.url } : {}),
          ...(typeof paperObj.metadataStatus === "string"
            ? { metadataStatus: paperObj.metadataStatus }
            : {}),
        },
      };
    });

    return {
      query,
      total: items.length,
      bodyCount,
      abstractCount,
      titleCount,
      requiresApiKey: false,
      configured: true,
      message: toolOut.message || `检索到 ${items.length} 条片段（其中正文片段 ${bodyCount} 条）。`,
      items,
    };
  }

  async metrics(
    settings: LiteratureAdapterSettings,
    request: LiteratureJournalMetricsRequest,
  ): Promise<LiteratureJournalMetricsResponse> {
    const queriedAt = new Date().toISOString();
    const seenJournals = new Set<string>();
    const journals: string[] = [];
    for (const raw of request.journals) {
      const trimmed = raw.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !seenJournals.has(key)) {
        seenJournals.add(key);
        journals.push(trimmed);
      }
    }

    if (journals.length === 0) {
      throw new Error("请至少输入一个期刊名称。");
    }

    // Fetch real paper citation counts from OpenAlex / Crossref when DOIs are provided
    const citationByJournal = new Map<string, { count: number; source: string }>();
    const citationByIndex = new Map<number, { count: number; source: string }>();
    const cleanedDois = (request.dois ?? [])
      .map((d) => cleanDisplayDoi(d))
      .filter(Boolean)
      .slice(0, 50);

    if (cleanedDois.length > 0) {
      try {
        const doiLookup = await this.runTool(settings, "get_paper_by_doi", {
          dois: cleanedDois,
          platform: "all",
        });
        const lookupObj =
          doiLookup.data && typeof doiLookup.data === "object" && !Array.isArray(doiLookup.data)
            ? (doiLookup.data as Record<string, unknown>)
            : {};
        const rawPapers = Array.isArray(lookupObj.papers)
          ? (lookupObj.papers as Array<Record<string, unknown>>)
          : [];
        const deduped = deduplicateSearchRecords(
          rawPapers.map((item) => normalizeRawPaperSearchRecord(item)),
        );
        const byNormDoi = new Map<string, UnifiedLiteratureRecord>();
        for (const rec of deduped) {
          const norm = normalizeDoi(rec.doi);
          if (norm) byNormDoi.set(norm, rec);
          if (rec.journal && rec.citationCount !== undefined) {
            const jKey = rec.journal.trim().toLowerCase();
            const prev = citationByJournal.get(jKey);
            if (!prev || rec.citationCount > prev.count) {
              citationByJournal.set(jKey, {
                count: rec.citationCount,
                source: rec.sources.includes("openalex")
                  ? "OpenAlex"
                  : rec.sources.includes("crossref")
                    ? "Crossref"
                    : rec.sources.join("/") || "OpenAlex/Crossref",
              });
            }
          }
        }
        cleanedDois.forEach((doi, index) => {
          const matched = byNormDoi.get(normalizeDoi(doi));
          if (matched?.citationCount !== undefined) {
            citationByIndex.set(index, {
              count: matched.citationCount,
              source: matched.sources.includes("openalex")
                ? "OpenAlex"
                : matched.sources.includes("crossref")
                  ? "Crossref"
                  : matched.sources.join("/") || "OpenAlex/Crossref",
            });
          }
        });
      } catch {
        // Real citation enrichment is best-effort; never fabricate fallback values.
      }
    }

    const configured = await this.isConfigKeyConfigured(settings, "EASYSCHOLAR_KEY");
    if (!configured) {
      const unconfiguredRows: LiteratureJournalMetricsRow[] = journals.map((journal, idx) => {
        const cit = citationByJournal.get(journal.toLowerCase()) ?? citationByIndex.get(idx);
        return {
          journal,
          status: "unconfigured",
          ...(cit ? { citationCount: cit.count, citationSource: cit.source } : {}),
          dataSource: METRICS_DATA_SOURCE,
          dataYearNote: METRICS_DATA_YEAR_NOTE,
          message: "未配置 EASYSCHOLAR_KEY，无法查询影响因子与分区（严禁模型估算或编造指标）",
        };
      });

      return {
        configured: false,
        requiresKey: "EASYSCHOLAR_KEY",
        queriedAt,
        dataSource: METRICS_DATA_SOURCE,
        dataYearNote: METRICS_DATA_YEAR_NOTE,
        rows: unconfiguredRows,
        message:
          "查询期刊影响因子、JCR 分区与中科院分区需配置 EasyScholar API Key（EASYSCHOLAR_KEY）。请前往 Literature Settings → API Key 配置。",
      };
    }

    const toolOut = await this.runTool(settings, "query_journal_metrics", {
      journals,
      includeRaw: Boolean(request.includeRaw),
    });

    const rawRows = Array.isArray(toolOut.data)
      ? toolOut.data.filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === "object"),
        )
      : [];

    const rows: LiteratureJournalMetricsRow[] = rawRows.map((row, idx) => {
      const journal = String(row.journal ?? journals[idx] ?? "");
      const rawStatus = String(row.status ?? "error");
      const status: LiteratureJournalMetricsRow["status"] =
        rawStatus === "found"
          ? "found"
          : rawStatus === "not_found"
            ? "not_found"
            : "error";
      const core =
        row.core && typeof row.core === "object" && !Array.isArray(row.core)
          ? (row.core as Record<string, unknown>)
          : {};
      const str = (key: string): string | undefined =>
        typeof core[key] === "string" && (core[key] as string).trim()
          ? (core[key] as string).trim()
          : undefined;
      const cit = citationByJournal.get(journal.toLowerCase()) ?? citationByIndex.get(idx);

      return {
        journal,
        status,
        ...(str("impact_factor") ? { impactFactor: str("impact_factor") } : {}),
        ...(str("impact_factor_5y") ? { impactFactor5y: str("impact_factor_5y") } : {}),
        ...(str("jcr_quartile") ? { jcrQuartile: str("jcr_quartile") } : {}),
        ...(str("ssci_quartile") ? { ssciQuartile: str("ssci_quartile") } : {}),
        ...(str("cas_upgraded") ? { casUpgraded: str("cas_upgraded") } : {}),
        ...(str("cas_base") ? { casBase: str("cas_base") } : {}),
        ...(str("cas_small") ? { casSmall: str("cas_small") } : {}),
        ...(str("cas_top") ? { casTop: str("cas_top") } : {}),
        ...(Array.isArray(core.cas_small_zones)
          ? { casSmallZones: core.cas_small_zones.map((z) => String(z)) }
          : {}),
        ...(str("xr") ? { xrZone: str("xr") } : {}),
        ...(str("jci") ? { jci: str("jci") } : {}),
        ...(str("esi") ? { esi: str("esi") } : {}),
        ...(str("warning") ? { warning: str("warning") } : {}),
        ...(str("ccf") ? { ccf: str("ccf") } : {}),
        ...(str("ei") ? { ei: str("ei") } : {}),
        ...(str("pku") ? { pku: str("pku") } : {}),
        ...(str("cssci") ? { cssci: str("cssci") } : {}),
        ...(str("cscd") ? { cscd: str("cscd") } : {}),
        ...(str("china_st_core") ? { chinaStCore: str("china_st_core") } : {}),
        ...(cit ? { citationCount: cit.count, citationSource: cit.source } : {}),
        dataSource: METRICS_DATA_SOURCE,
        dataYearNote: METRICS_DATA_YEAR_NOTE,
        ...(typeof row.message === "string" && row.message ? { message: row.message } : {}),
      };
    });

    return {
      configured: true,
      requiresKey: "EASYSCHOLAR_KEY",
      queriedAt,
      dataSource: METRICS_DATA_SOURCE,
      dataYearNote: METRICS_DATA_YEAR_NOTE,
      rows,
      message: toolOut.message || `已完成 ${rows.length} 本期刊的实时指标查询。`,
    };
  }

  async citations(
    settings: LiteratureAdapterSettings,
    request: LiteratureCitationLookupRequest,
  ): Promise<LiteratureCitationResponse> {
    const queriedAt = new Date().toISOString();
    const cleanDoi = cleanDisplayDoi(request.doi);
    const paperId = request.paperId?.trim();
    const arxivId = request.arxivId?.trim();

    if (!cleanDoi && !paperId && !arxivId) {
      throw new Error("请提供 DOI、arXiv ID 或 Paper ID 以追踪引文关系。");
    }

    if (!this.hasCliAvailable(settings)) {
      return lookupCitationsFederated(request, { fetchImpl: this.federatedFetch() });
    }

    const lookupArgs: Record<string, unknown> = {
      ...(cleanDoi ? { doi: cleanDoi } : {}),
      ...(paperId ? { paperId } : {}),
      ...(arxivId ? { arxivId } : {}),
    };

    const wantReferences = request.relation === "references" || request.relation === "both";
    const wantCitations = request.relation === "citations" || request.relation === "both";

    const [refsOut, citsOut] = await Promise.all([
      wantReferences
        ? this.runTool(settings, "get_paper_references", lookupArgs)
        : Promise.resolve(undefined),
      wantCitations
        ? this.runTool(settings, "get_paper_citations", lookupArgs)
        : Promise.resolve(undefined),
    ]);

    const references = refsOut
      ? this.normalizeCitationList(refsOut.data, "references")
      : undefined;
    const citations = citsOut
      ? this.normalizeCitationList(citsOut.data, "citations")
      : undefined;

    return {
      ...(cleanDoi ? { targetDoi: cleanDoi } : {}),
      ...(references ? { references } : {}),
      ...(citations ? { citations } : {}),
      queriedAt,
    };
  }

  private normalizeCitationList(
    rawData: unknown,
    relation: "citations" | "references",
  ): LiteratureCitationList {
    const obj =
      rawData && typeof rawData === "object" && !Array.isArray(rawData)
        ? (rawData as Record<string, unknown>)
        : {};
    const rawProvider = String(obj.provider ?? "openalex");
    const provider: LiteratureCitationList["provider"] =
      rawProvider === "crossref" || rawProvider === "semantic_scholar"
        ? rawProvider
        : "openalex";

    const rawPapers = Array.isArray(obj.papers)
      ? obj.papers.filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === "object"),
        )
      : [];

    const papers: LiteratureCitationItem[] = rawPapers.map((item, idx) => {
      const authors: string[] = [];
      if (Array.isArray(item.authors)) {
        for (const a of item.authors) {
          if (typeof a === "string" && a.trim()) authors.push(a.trim());
          else if (a && typeof a === "object" && typeof (a as Record<string, unknown>).name === "string") {
            const name = ((a as Record<string, unknown>).name as string).trim();
            if (name) authors.push(name);
          }
        }
      }
      const cleanDoi = cleanDisplayDoi(typeof item.doi === "string" ? item.doi : undefined);
      const itemSourceRaw = String(item.source ?? provider);
      const source: LiteratureCitationItem["source"] =
        itemSourceRaw === "crossref" || itemSourceRaw === "semantic_scholar"
          ? itemSourceRaw
          : "openalex";

      return {
        paperId: String(item.paperId ?? cleanDoi ?? `${relation}-${idx}`),
        ...(cleanDoi ? { doi: cleanDoi } : {}),
        title: String(item.title ?? cleanDoi ?? "Untitled").trim() || "Untitled",
        authors,
        ...(typeof item.year === "number" && Number.isInteger(item.year)
          ? { year: item.year }
          : {}),
        ...(typeof item.venue === "string" && item.venue.trim()
          ? { venue: item.venue.trim() }
          : {}),
        citationCount: typeof item.citationCount === "number" ? Math.max(0, item.citationCount) : 0,
        referenceCount:
          typeof item.referenceCount === "number" ? Math.max(0, item.referenceCount) : 0,
        ...(typeof item.influentialCitationCount === "number"
          ? { influentialCitationCount: item.influentialCitationCount }
          : {}),
        ...(typeof item.url === "string" && item.url ? { url: item.url } : {}),
        source,
        ...(typeof item.number === "number" ? { number: item.number } : {}),
      };
    });

    return {
      target: String(obj.target ?? ""),
      relation,
      provider,
      total: typeof obj.total === "number" ? obj.total : papers.length,
      ...(typeof obj.citedByCount === "number" ? { citedByCount: obj.citedByCount } : {}),
      ...(typeof obj.numberedTo === "number" ? { numberedTo: obj.numberedTo } : {}),
      ...(Array.isArray(obj.missing)
        ? { missingNumbers: obj.missing.map((n) => Number(n)).filter(Number.isFinite) }
        : {}),
      notes: Array.isArray(obj.notes) ? obj.notes.map((n) => String(n)) : [],
      papers,
    };
  }

  async downloadSinglePaper(
    settings: LiteratureAdapterSettings,
    args: SinglePaperDownloadArgs,
    options?: { signal?: AbortSignal },
  ): Promise<SinglePaperDownloadOutcome> {
    const timeoutMs = Math.max(60_000, (settings.timeoutSec || 120) * 1_000);
    const isCnki =
      args.source?.toLowerCase() === "cnki" ||
      Boolean(args.cnkiId) ||
      Boolean(args.paperId?.toLowerCase().startsWith("cnki:"));

    if (isCnki) {
      const cnkiId = args.cnkiId || args.paperId;
      if (!cnkiId || !args.title) {
        return {
          ok: false,
          supplements: [],
          attempts: [],
          failureClass: "unsupported",
          error: "中国知网（CNKI）单篇下载需要提供文献 cnkiId 与标题。",
        };
      }
      const out = await this.runTool(
        settings,
        "download_cnki",
        {
          items: [
            {
              id: cnkiId,
              title: args.title,
              ...(args.doi ? { doi: cleanDisplayDoi(args.doi) } : {}),
              ...(args.journal ? { journal: args.journal } : {}),
            },
          ],
          ...(args.savePath ? { savePath: args.savePath } : {}),
          ...(args.folderName ? { folderName: args.folderName } : {}),
          ...(args.school ? { school: args.school } : {}),
        },
        { timeoutMs, signal: options?.signal },
      );
      const dataObj =
        out.data && typeof out.data === "object" && !Array.isArray(out.data)
          ? (out.data as Record<string, unknown>)
          : {};
      const succeeded = Number(dataObj.succeeded ?? 0) > 0;
      const folder = typeof dataObj.folder === "string" ? dataObj.folder : undefined;
      return {
        ok: succeeded,
        supplements: [],
        attempts: [
          {
            stage: "cnki_entitled",
            status: succeeded ? "ok" : "error",
            message: out.message || (succeeded ? "CNKI 下载完成" : "CNKI 下载未完成"),
          },
        ],
        ...(folder ? { runLogDir: folder } : {}),
        ...(!succeeded
          ? {
              failureClass: "needs_user",
              error: out.message || "CNKI 文献下载失败，请确认桌面扩展与校园授权状态。",
            }
          : {}),
      };
    }

    const cleanDoi = cleanDisplayDoi(args.doi);
    const paperId = args.paperId?.trim() || cleanDoi;
    if (!paperId) {
      return {
        ok: false,
        supplements: [],
        attempts: [],
        failureClass: "unsupported",
        error: "缺少可下载的 DOI 或 Paper ID。",
      };
    }

    const publicAttempts: LiteratureDownloadAttempt[]=[];
    const publicFailure=(stage:string,error:unknown):LiteratureDownloadAttempt=>{
      options?.signal?.throwIfAborted();
      const network=classifyDownloadFailure([],String(error))==="external";
      const storage=/EACCES|ENOSPC|EPERM|EEXIST|下载目录/.test(String(error));
      const code=error instanceof ArticleSourceError ? error.code :
        network ? "source_busy" : storage ? "file_error" : "invalid_pdf";
      const message=error instanceof ArticleSourceError ? error.message :
        network ? "公开存档连接失败或请求超时。" : storage ? "请检查保存位置与剩余空间。" : "公开存档未返回可校验的 PDF。";
      return {stage,status:"error",code,message};
    };
    const provider=articleProvider(cleanDoi.toLowerCase());
    if (provider && args.savePath && !args.folderName) {
      try {
        const open=await openRepositoryArticle(this.fetchImpl,cleanDoi,args.savePath,options?.signal);
        if (open) return {ok:true,pdfPath:open.path,supplements:[],isPreprint:open.isPreprint,
          attempts:[{stage:open.source,status:"ok",message:open.detail}]};
      } catch (error) {
        publicAttempts.push(publicFailure(provider,error));
      }
    }
    const arxivDoi=/^10\.48550\/arxiv\.\d{4}\.\d{4,5}(?:v\d+)?$/i.test(cleanDoi);
    if (cleanDoi && args.savePath && !args.folderName && (args.useEntitledAccess === false || arxivDoi) &&
        (args.pmcid || arxivDoi || /^10\.21105\/joss\./i.test(cleanDoi))) {
      try {
        const open = await openArticle(this.fetchImpl, cleanDoi, args.pmcid, args.savePath, options?.signal);
        if (args.includeSupplements && open?.supplements.length) {
          await sizeArchiveSupplements(open.supplements,this.fetchImpl,options?.signal);
        }
        if (open) return {
          ok: true, pdfPath: open.path, supplements: args.includeSupplements ? open.supplements : [],
          ...(open.source==="arxiv" ? {isPreprint:true} : {}),
          attempts: [{stage:open.source, status:"ok", message:open.detail}],
        };
      } catch (error) {
        publicAttempts.push(publicFailure(arxivDoi ? "arxiv" : args.pmcid ? "pmc-open-access" : "joss",error));
        // A network error on a public mirror does not disable other configured sources.
      }
    }
    const out = await this.runTool(
      settings,
      "download_with_fallback",
      {
        source: args.source?.trim() || "crossref",
        paperId,
        doi: cleanDoi,
        title: args.title?.trim() || "",
        ...(args.savePath ? { savePath: args.savePath } : {}),
        useEntitledAccess: args.useEntitledAccess !== false,
        useSciHub: Boolean(args.useSciHub),
        content: args.includeSupplements ? "pdf,supplements" : "pdf",
        ...(args.batch ? { batch: args.batch } : {}),
      },
      { timeoutMs, signal: options?.signal },
    ).catch((error:unknown)=>{
      options?.signal?.throwIfAborted();
      if (!cleanDoi || !args.savePath || args.folderName) throw error;
      const message=error instanceof Error && /timeout|超时/i.test(error.message) ? "PaperSearch 请求超时。" : "PaperSearch 下载服务不可用。";
      return {message,data:{attempts:[{stage:"paper-search",status:"error",message}]}};
    });

    const dataObj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};

    const attempts: LiteratureDownloadAttempt[] = Array.isArray(dataObj.attempts)
      ? dataObj.attempts
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
          .map((a) => ({
            stage: String(a.stage ?? "download"),
            status:
              a.status === "ok" ? "ok" : a.status === "skipped" ? "skipped" : "error",
            message: String(a.message ?? ""),
            ...(typeof a.code === "string" ? { code: a.code } : {}),
          }))
      : [];

    const supplements: LiteratureSupplementItem[] = Array.isArray(dataObj.supplements)
      ? dataObj.supplements
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
          .map((s) => {
            const filePath = typeof s.file === "string" && s.file ? s.file : undefined;
            const label = String(s.label ?? (filePath ? basename(filePath) : "Supplement"));
            const statusRaw = String(s.status ?? "failed");
            const status: LiteratureSupplementItem["status"] =
              statusRaw === "saved"
                ? "saved"
                : statusRaw === "skipped"
                  ? "skipped"
                  : "failed";
            return {
              id: randomUUID(),
              label,
              filename: filePath ? basename(filePath) : sanitizeFilename(label),
              ...(filePath ? { path: filePath } : {}),
              status,
              ...(typeof s.size === "number" ? { size: s.size } : {}),
              ...(filePath && /\.pdf$/i.test(filePath)
                ? { mimeType: "application/pdf" }
                : {}),
              source: "paper-search-school",
              ...(typeof s.reason === "string" ? { reason: s.reason } : {}),
            };
          })
      : [];

    const pdfPath =
      typeof dataObj.path === "string" && dataObj.path.trim() && dataObj.format !== "jats-xml"
        ? dataObj.path.trim()
        : undefined;
    const ok = dataObj.status === "ok" && Boolean(pdfPath);
    const reviewObj =
      dataObj.review && typeof dataObj.review === "object" && !Array.isArray(dataObj.review)
        ? (dataObj.review as Record<string, unknown>)
        : undefined;
    const reviewNote =
      reviewObj && typeof reviewObj.reason === "string" ? reviewObj.reason : undefined;

    attempts.unshift(...publicAttempts);
    if (!ok && (cleanDoi || paperId) && args.savePath && !args.folderName && !reviewNote) {
      if (!this.hasCustomRunner) {
        try {
          const campus = await downloadCampusOrOpenPdf({
            doi: cleanDoi || undefined,
            arxivId: /^10\.48550\/arxiv\.(.+)$/i.exec(cleanDoi)?.[1],
            pmcid: args.pmcid,
            saveRoot: args.savePath,
            useEntitledAccess: args.useEntitledAccess !== false,
            signal: options?.signal,
            fetchImpl: this.federatedFetch(),
          });
          attempts.push(...campus.attempts);
          if (campus.ok && campus.pdfPath) {
            return {
              ok: true,
              pdfPath: campus.pdfPath,
              attempts,
              supplements,
              isPreprint: campus.isPreprint,
              ...(typeof dataObj.runLog === "string" ? { runLogDir: dataObj.runLog } : {}),
            };
          }
        } catch (error) {
          attempts.push(publicFailure("campus-oa", error));
        }
      }
      if (cleanDoi) {
        try {
          const open=await openIndexedArticle(this.fetchImpl,cleanDoi,args.savePath,options?.signal);
          if (open) {
            attempts.push({stage:open.source,status:"ok",message:open.detail});
            return {ok:true,pdfPath:open.path,attempts,supplements,isPreprint:open.isPreprint,
              ...(typeof dataObj.runLog==="string"?{runLogDir:dataObj.runLog}:{})};
          }
          attempts.push({stage:"openalex-oa",status:"skipped",message:"没有匹配的可自动下载的开放全文。"});
        } catch (error) {
          attempts.push(publicFailure("openalex-oa",error));
        }
      }
    }
    const failureClass = ok ? undefined : classifyDownloadFailure(attempts, out.message);
    const diagnosis=downloadIssue({attempts,failureClass,error:out.message,useEntitledAccess:args.useEntitledAccess!==false});

    return {
      ok,
      ...(pdfPath ? { pdfPath } : {}),
      ...(dataObj.version === "preprint" ? { isPreprint: true } : {}),
      supplements,
      attempts,
      ...(failureClass ? { failureClass } : {}),
      ...(reviewNote ? { reviewNote } : {}),
      ...(typeof dataObj.runLog === "string" ? { runLogDir: dataObj.runLog } : {}),
      ...(!ok
        ? {
            error:
              reviewNote ||
              (failureClass==="no_access" ? diagnosis.title+"。"+diagnosis.details.join("") : "") ||
              attempts.find((a) => a.status === "error")?.message ||
              out.message ||
              "未找到可用的开放获取或已授权全文 PDF。",
          }
        : {}),
    };
  }

  /**
   * Discovers Open-Access Supporting Information files via NCBI PMC E-utilities JATS XML
   * and verifies Springer Nature OA ESM static URLs (or PMC OA binary URLs) via HTTP HEAD.
   */
  async discoverOaSupplements(
    record: Pick<UnifiedLiteratureRecord, "doi" | "pmcid" | "supplements">,
  ): Promise<LiteratureSupplementItem[]> {
    const cleanDoi = cleanDisplayDoi(record.doi);
    let pmcid = record.pmcid?.trim();

    if (!pmcid && cleanDoi) {
      const esearchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pmc&term=${encodeURIComponent(cleanDoi)}[DOI]&retmode=json`;
      const esearchRes = await this.fetchImpl(esearchUrl, {
        method: "GET",
        signal: AbortSignal.timeout(15_000),
      });
      if (esearchRes.ok) {
        const payload = (await esearchRes.json()) as {
          esearchresult?: { idlist?: string[] };
        };
        const firstId = payload.esearchresult?.idlist?.[0]?.trim();
        if (firstId && /^\d+$/.test(firstId)) {
          pmcid = `PMC${firstId}`;
        }
      }
    }

    if (!pmcid) {
      return [];
    }

    const pmcNumericId = pmcid.replace(/^PMC/i, "").trim();
    if (!/^\d+$/.test(pmcNumericId)) {
      return [];
    }

    const efetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=${encodeURIComponent(pmcNumericId)}&retmode=xml`;
    const xmlRes = await this.fetchImpl(efetchUrl, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
    if (!xmlRes.ok) {
      return [];
    }
    const xmlText = await xmlRes.text();
    const extracted = parseJatsSupplementaryMaterials(xmlText);
    if (extracted.length === 0) {
      return [];
    }

    const isSpringerFamily = /^10\.(?:1038|1007|1186)\//i.test(cleanDoi);
    const discovered: LiteratureSupplementItem[] = [];

    for (const item of extracted) {
      const candidateUrls: string[] = [];
      if (/^https:\/\//i.test(item.href)) {
        candidateUrls.push(item.href);
      } else {
        if (isSpringerFamily && cleanDoi) {
          candidateUrls.push(
            `https://static-content.springer.com/esm/art%3A${encodeURIComponent(cleanDoi)}/MediaObjects/${encodeURIComponent(item.href)}`,
          );
        }
        candidateUrls.push(
          `https://pmc.ncbi.nlm.nih.gov/articles/PMC${pmcNumericId}/bin/${encodeURIComponent(item.href)}`,
        );
      }

      let verifiedUrl: string | undefined;
      let size: number | undefined;
      let mimeType = item.mimeType;

      for (const candidateUrl of candidateUrls) {
        try {
          const headRes = await this.fetchImpl(candidateUrl, {
            method: "HEAD",
            redirect: "follow",
            signal: AbortSignal.timeout(12_000),
          });
          if (!headRes.ok) continue;
          const contentType = headRes.headers.get("content-type") ?? "";
          if (/text\/html/i.test(contentType) && !/\.html?$/i.test(item.href)) {
            continue;
          }
          verifiedUrl = candidateUrl;
          const lengthHeader = headRes.headers.get("content-length");
          if (lengthHeader && /^\d+$/.test(lengthHeader)) {
            size = Number(lengthHeader);
          }
          if (contentType) {
            mimeType = contentType.split(";")[0]?.trim() || mimeType;
          }
          break;
        } catch {
          // Try next candidate URL.
        }
      }

      if (!verifiedUrl) continue;

      const filename = sanitizeFilename(item.href);
      const existingSaved = record.supplements.find(
        (s) =>
          s.status === "saved" &&
          s.path &&
          (s.remoteUrl === verifiedUrl || s.filename.toLowerCase() === filename.toLowerCase()),
      );

      if (existingSaved) {
        discovered.push({ ...existingSaved, remoteUrl: verifiedUrl });
      } else {
        discovered.push({
          id: randomUUID(),
          label: item.label,
          filename,
          remoteUrl: verifiedUrl,
          status: "available",
          ...(size !== undefined ? { size } : {}),
          ...(mimeType ? { mimeType } : {}),
          source: "oa-pmc-springer",
        });
      }
    }

    return discovered;
  }

  /**
   * Streams an Open-Access Supporting Information file to `<paperDownloadDir>/supplements/<filename>`,
   * enforcing size <= 256 MB and atomic write.
   */
  async downloadOaSupplement(
    item: LiteratureSupplementItem,
    paperDownloadDir: string,
    signal?: AbortSignal,
  ): Promise<LiteratureSupplementItem> {
    if (!item.remoteUrl || !/^https:\/\//i.test(item.remoteUrl)) {
      throw new Error("缺少有效的开放获取 Supporting Information HTTPS 下载链接。");
    }

    const supplementsDir = join(paperDownloadDir, "supplements");
    await mkdir(supplementsDir, { recursive: true });
    const safeName = sanitizeFilename(item.filename || basename(new URL(item.remoteUrl).pathname));
    const destination = join(supplementsDir, safeName);
    const archived=await readArchiveSupplement(item,this.fetchImpl,signal);
    if (archived) {
      signal?.throwIfAborted();
      if(!existsSync(destination)) await atomicWriteFile(destination,archived,{replace:false});
      else if(!readFileSync(destination).equals(archived))throw Error("该目录已有同名的其他文件。");
      return {...item,filename:safeName,path:destination,status:"saved",size:archived.length,mimeType:"application/pdf"};
    }

    const response = await this.fetchImpl(item.remoteUrl, {
      method: "GET",
      redirect: "follow",
      signal: signal ?? AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
      throw new Error(`下载开放获取 SI 失败（HTTP ${response.status}）。`);
    }

    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_OA_SUPPLEMENT_BYTES) {
      throw new Error("Supporting Information 文件超过 256 MB 安全上限，已取消下载。");
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_OA_SUPPLEMENT_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new Error("Supporting Information 文件超过 256 MB 安全上限，已中止写入。");
          }
          chunks.push(value);
        }
      }
    } else {
      const arrayBuf = new Uint8Array(await response.arrayBuffer());
      if (arrayBuf.byteLength > MAX_OA_SUPPLEMENT_BYTES) {
        throw new Error("Supporting Information 文件超过 256 MB 安全上限。");
      }
      totalBytes = arrayBuf.byteLength;
      chunks.push(arrayBuf);
    }

    if (totalBytes === 0) {
      throw new Error("下载到的 Supporting Information 文件为空。");
    }

    const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    await atomicWriteFile(destination, combined);

    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ||
      item.mimeType ||
      (/\.pdf$/i.test(safeName) ? "application/pdf" : undefined);

    return {
      ...item,
      filename: safeName,
      path: destination,
      status: "saved",
      size: totalBytes,
      ...(contentType ? { mimeType: contentType } : {}),
      source: item.source ?? "oa-pmc-springer",
    };
  }

  async zoteroStatus(settings: LiteratureAdapterSettings): Promise<LiteratureZoteroStatus> {
    const zoteroExe = detectZoteroExecutable(this.env, this.platform);
    const res = await this.runCli(settings, ["zotero"], { timeoutMs: 15_000 });
    const parsed = this.safeParseObject(res.stdout) ?? {};
    return this.normalizeZoteroStatus(parsed, zoteroExe);
  }

  async zoteroOpen(settings: LiteratureAdapterSettings): Promise<LiteratureZoteroStatus> {
    const zoteroExe = detectZoteroExecutable(this.env, this.platform);
    const res = await this.runCli(settings, ["zotero", "open"], { timeoutMs: 65_000 });
    const parsed = this.safeParseObject(res.stdout) ?? {};
    return this.normalizeZoteroStatus(parsed, zoteroExe);
  }

  async zoteroAllow(settings: LiteratureAdapterSettings): Promise<LiteratureZoteroStatus> {
    const zoteroExe = detectZoteroExecutable(this.env, this.platform);
    const res = await this.runCli(settings, ["zotero", "allow"], { timeoutMs: 90_000 });
    const parsed = this.safeParseObject(res.stdout) ?? {};
    return this.normalizeZoteroStatus(parsed, zoteroExe);
  }

  async zoteroCollectionsAndTags(settings: LiteratureAdapterSettings): Promise<{
    collections: LiteratureZoteroCollection[];
    tags: LiteratureZoteroTag[];
  }> {
    const out = await this.runTool(settings, "zotero_items", { collections: true });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "无法读取本地 Zotero 分类列表。")));
    }
    const collections: LiteratureZoteroCollection[] = Array.isArray(obj.collections)
      ? obj.collections
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
          .map((c) => ({
            key: String(c.key ?? ""),
            name: String(c.name ?? ""),
            path: String(c.path ?? c.name ?? ""),
            ...(typeof c.parent === "string" && c.parent ? { parent: c.parent } : {}),
            items: Number(c.items ?? 0),
          }))
      : [];
    const tags: LiteratureZoteroTag[] = Array.isArray(obj.tags)
      ? obj.tags
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
          .map((t) => ({
            tag: String(t.tag ?? ""),
            items: Number(t.items ?? 0),
          }))
      : [];
    return { collections, tags };
  }

  async zoteroItems(
    settings: LiteratureAdapterSettings,
    options?: {
      collection?: string;
      query?: string;
      fulltext?: boolean;
      tag?: string;
      dois?: string[];
      missingPdf?: boolean;
      limit?: number;
    },
  ): Promise<{ count: number; items: LiteratureZoteroItem[]; withoutDoi?: number }> {
    const args: Record<string, unknown> = {
      ...(options?.collection?.trim() ? { collection: options.collection.trim() } : {}),
      ...(options?.query?.trim() ? { query: options.query.trim() } : {}),
      ...(options?.fulltext !== undefined ? { fulltext: options.fulltext } : {}),
      ...(options?.tag?.trim() ? { tag: options.tag.trim() } : {}),
      ...(options?.dois?.length ? { dois: options.dois } : {}),
      ...(options?.missingPdf !== undefined ? { missingPdf: options.missingPdf } : {}),
      limit: Math.min(Math.max(options?.limit ?? 100, 1), 1000),
    };
    const hasFilter = Boolean(
      args.collection || args.query || args.tag || args.dois || args.missingPdf,
    );
    if (!hasFilter) {
      // In PaperSearch zotero_items, omitting all filters lists collections instead of items;
      // pass trash: false to explicitly list library items!
      args.trash = false;
    }

    const out = await this.runTool(settings, "zotero_items", args);
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "无法读取本地 Zotero 文献条目。")));
    }

    const rawItems = Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.found)
        ? obj.found
        : [];
    const items: LiteratureZoteroItem[] = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => this.normalizeZoteroItem(item));

    return {
      count: typeof obj.count === "number" ? obj.count : items.length,
      items,
      ...(typeof obj.withoutDoi === "number" ? { withoutDoi: obj.withoutDoi } : {}),
    };
  }

  private normalizeZoteroItem(item: Record<string, unknown>): LiteratureZoteroItem {
    return {
      key: String(item.key ?? ""),
      itemType: String(item.itemType ?? "journalArticle"),
      title: String(item.title ?? "Untitled"),
      firstAuthor: String(item.firstAuthor ?? item.author ?? ""),
      year: String(item.year ?? ""),
      journal: String(item.journal ?? item.publicationTitle ?? ""),
      doi: cleanDisplayDoi(typeof item.doi === "string" ? item.doi : undefined),
      pmid: String(item.pmid ?? ""),
      collections: Array.isArray(item.collections)
        ? item.collections.map((c) => String(c))
        : [],
      tags: Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [],
      pdf: Boolean(item.pdf),
      children: Number(item.children ?? 0),
    };
  }

  async zoteroItemDetail(
    settings: LiteratureAdapterSettings,
    item: string,
  ): Promise<Record<string, unknown>> {
    const cleanItem = item.trim();
    if (!cleanItem) throw new Error("请提供 Zotero 条目 key 或 DOI。");
    const out = await this.runTool(settings, "zotero_item", { item: cleanItem });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "无法读取 Zotero 条目详情。")));
    }
    return obj;
  }

  async zoteroDuplicates(
    settings: LiteratureAdapterSettings,
    collection?: string,
  ): Promise<LiteratureZoteroDuplicateGroup[]> {
    const out = await this.runTool(settings, "zotero_duplicates", {
      ...(collection?.trim() ? { collection: collection.trim() } : {}),
    });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "无法执行 Zotero 文献查重。")));
    }
    const groups = Array.isArray(obj.groups) ? obj.groups : [];
    return groups
      .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object"))
      .map((g) => ({
        by: g.by === "title" ? "title" : "doi",
        value: String(g.value ?? ""),
        items: Array.isArray(g.items)
          ? g.items
              .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
              .map((it) => ({
                ...this.normalizeZoteroItem(it),
                ...(typeof it.dateAdded === "string" ? { dateAdded: it.dateAdded } : {}),
              }))
          : [],
      }));
  }

  async zoteroExport(
    settings: LiteratureAdapterSettings,
    request: LiteratureZoteroExportRequest,
    outputFilePath?: string,
  ): Promise<LiteratureZoteroExportResponse> {
    const out = await this.runTool(settings, "zotero_export", {
      ...(request.items?.length ? { items: request.items } : {}),
      ...(request.collection?.trim() ? { collection: request.collection.trim() } : {}),
      format: request.format,
      ...(request.style?.trim() ? { style: request.style.trim() } : {}),
      ...(outputFilePath ? { output: outputFilePath } : {}),
    });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "导出 Zotero 参考文献失败。")));
    }
    const savedPath = typeof obj.output === "string" ? obj.output : outputFilePath;
    const text =
      typeof obj.text === "string"
        ? obj.text
        : savedPath && existsSync(savedPath)
          ? readFileSync(savedPath, "utf8")
          : "";
    return {
      count: Number(obj.count ?? 0),
      format: String(obj.format ?? request.format),
      text,
      ...(savedPath ? { savedPath } : {}),
    };
  }

  async zoteroRunSave(
    settings: LiteratureAdapterSettings,
    args: Record<string, unknown>,
  ): Promise<{ message: string; data: Record<string, unknown> }> {
    const out = await this.runTool(settings, "zotero_save", args, { timeoutMs: 120_000 });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "Zotero 归档操作未成功。")));
    }
    return { message: out.message, data: obj };
  }

  async zoteroRunEdit(
    settings: LiteratureAdapterSettings,
    args: Record<string, unknown>,
  ): Promise<{ message: string; data: Record<string, unknown> }> {
    const out = await this.runTool(settings, "zotero_edit", args, { timeoutMs: 120_000 });
    const obj =
      out.data && typeof out.data === "object" && !Array.isArray(out.data)
        ? (out.data as Record<string, unknown>)
        : {};
    if (!out.ok) {
      throw new Error(String(obj.next ?? obj.message ?? (out.message || "Zotero 编辑操作未成功。")));
    }
    return { message: out.message, data: obj };
  }
}
