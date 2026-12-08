import {
  buildHplcDatasetDigest, buildLocalHplcCommentary, HPLC_CURVE_METRICS, parseLocalHplcCurveQuery, resolveHplcCurve,
  validateAndNormalizeCurvePlan, type HplcCurveCommentary, type HplcCurveDataset, type ResolvedHplcCurve,
} from "../../shared/hplc/curve-assistant";
import type { IlluminateAPI } from "../../shared/ipc";

export const HPLC_AI_STATUS_ROUTE = "/__illuminate-local/hplc/ai-status";
export const HPLC_AI_GENERATE_ROUTE = "/__illuminate-local/hplc/ai-generate";
export const HPLC_SESSION_AI_KEY = "illuminate.hplc.deepseek.session";
const DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const DEFAULT_MODEL = "deepseek-chat";

export interface HplcSessionWebConfig { apiKey?: string; model?: string; baseURL?: string }
export interface HplcDesktopAI { generate: IlluminateAPI["ai"]["generate"]; cancel: IlluminateAPI["ai"]["cancel"] }
export interface HplcWebAIStatus { configured: boolean; provider?: string; model?: string; baseURL?: string; source?: "env" | "none" }

export interface HplcCurveGeneration {
  resolved: ResolvedHplcCurve;
  commentary: HplcCurveCommentary;
  fallbackReason?: string;
}

/** Session-only DeepSeek key for Web preview mode (never persisted to disk). */
export function readHplcSessionAIConfig(): HplcSessionWebConfig | undefined {
  try {
    const raw = window.sessionStorage.getItem(HPLC_SESSION_AI_KEY);
    if (!raw) return;
    const value = JSON.parse(raw) as HplcSessionWebConfig;
    return value && typeof value === "object" && typeof value.apiKey === "string" && value.apiKey.trim() ? value : undefined;
  } catch { return; }
}

export function writeHplcSessionAIConfig(config: HplcSessionWebConfig | undefined) {
  try {
    if (config?.apiKey?.trim()) window.sessionStorage.setItem(HPLC_SESSION_AI_KEY, JSON.stringify({
      apiKey: config.apiKey.trim(), model: config.model?.trim() || DEFAULT_MODEL, baseURL: config.baseURL?.trim() || DEFAULT_BASE_URL,
    }));
    else window.sessionStorage.removeItem(HPLC_SESSION_AI_KEY);
  } catch { /* storage unavailable */ }
}

let statusCache: { at: number; value: HplcWebAIStatus | undefined } | undefined;

/** Query the local Vite bridge for DeepSeek configuration (cached for 30 s). */
export async function fetchHplcWebAIStatus(signal?: AbortSignal): Promise<HplcWebAIStatus | undefined> {
  if (statusCache && Date.now() - statusCache.at < 30_000) return statusCache.value;
  let value: HplcWebAIStatus | undefined;
  try {
    const response = await fetch(HPLC_AI_STATUS_ROUTE, { cache: "no-store", signal });
    if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
      const json = await response.json() as HplcWebAIStatus;
      value = { configured: Boolean(json.configured), provider: json.provider, model: json.model, baseURL: json.baseURL, source: json.source };
    }
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  statusCache = { at: Date.now(), value };
  return value;
}

export function resetHplcWebAIStatusCache() { statusCache = undefined; }

export function buildHplcCurveSystemPrompt(): string {
  const metrics = Object.entries(HPLC_CURVE_METRICS).map(([id, info]) => id + " = " + info.label).join("; ");
  return [
    "你是 Illuminate HPLC Analyzer 的绘图规划助手。用户会用中文或英文描述想要的曲线，你只负责输出 JSON 绘图方案。",
    "严格规则：",
    "1. 只能使用数据摘要 digest 中真实存在的 metric 与 compound key；不要编造化合物、实验组或数值。",
    "2. 所有数值统计由程序重新计算；commentary 只能引用 digest 中给出的 n/min/max/mean/sd/anomalies，不确定时不要写数字。",
    "3. 只输出一个 JSON 对象，不要 markdown，不要解释。",
    "JSON 结构：",
    "{\"spec\":{\"title\":string,\"chartKind\":\"line\"|\"bar\"|\"scatter\",\"xAxis\":\"sample\"|\"file\"|\"group\",",
    "\"series\":[{\"metric\":string,\"compound\"?:string,\"label\"?:string}] (1-6 项),\"groups\"?:string[],\"sampleQuery\"?:string,",
    "\"includeExcluded\"?:boolean,\"showTrendline\"?:boolean},",
    "\"commentary\":{\"headline\":string,\"findings\":string[],\"anomalies\":string[],\"limitations\":string[]}}",
    "可用 metric：" + metrics + "；工作簿数据也可使用 digest.metrics[].metric 原样字符串。",
    "约定：‘随各个 PDF/文件’ → xAxis=file；‘随样品编号’ → sample；‘按组/组间/柱状图对比各组’ → bar + group；",
    "‘相关性/散点’ → scatter，series[0] 为 X 轴、series[1] 为 Y 轴，并设 showTrendline=true；",
    "conversionPct/remainingPct 属于底物 (role=substrate)；yieldPct/selectivityPct 属于产物；‘底物’指 role=substrate 的化合物；",
    "‘包含排除/异常样品’ → includeExcluded=true；groups 填 digest.groups 中的名称或其前缀（如 329A 可匹配 329A-A、329A-B）。",
  ].join("\n");
}

export function buildHplcCurveUserPrompt(prompt: string, dataset: HplcCurveDataset): string {
  return "数据摘要 digest：\n" + buildHplcDatasetDigest(dataset) + "\n\n用户需求：" + prompt.trim().slice(0, 1_200) + "\n\n请输出 JSON 绘图方案。";
}

function abortError() {
  return new DOMException("已停止生成曲线。", "AbortError");
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, "").slice(0, 240);

function friendlyReason(error: unknown) {
  const text = errorText(error);
  if (/api\s*key|apikey|密钥|401|unauthori[sz]ed|credential|未配置/iu.test(text)) return "DeepSeek API Key 未配置或无效，已使用本地智能解析。（" + text + "）";
  if (/fetch|network|ENOTFOUND|ECONN|timeout|超时|网络/iu.test(text)) return "无法连接 DeepSeek（网络异常），已使用本地智能解析。";
  if (/JSON|方案|不存在/u.test(text)) return "DeepSeek 返回的方案无法校验，已使用本地智能解析。（" + text + "）";
  return "DeepSeek 调用失败，已使用本地智能解析。（" + text + "）";
}

function localResult(prompt: string, dataset: HplcCurveDataset, fallbackReason?: string): HplcCurveGeneration {
  const resolved = resolveHplcCurve(dataset, parseLocalHplcCurveQuery(prompt, dataset));
  return { resolved, commentary: buildLocalHplcCommentary(resolved), fallbackReason };
}

/** Merge AI commentary with verified local statistics so every number on screen is recomputed. */
function mergeCommentary(ai: Omit<HplcCurveCommentary, "source" | "model">, resolved: ResolvedHplcCurve, model?: string): HplcCurveCommentary {
  const local = buildLocalHplcCommentary(resolved);
  const unique = (items: string[]) => [...new Set(items.map((item) => item.trim()).filter(Boolean))];
  return {
    headline: ai.headline || local.headline,
    findings: unique([...ai.findings.slice(0, 5), ...local.findings]).slice(0, 10),
    anomalies: unique(local.anomalies.length ? local.anomalies : ai.anomalies).slice(0, 10),
    limitations: unique([...local.limitations, ...ai.limitations.slice(0, 3)]).slice(0, 8),
    source: "ai", model,
  };
}

async function postWebGenerate(system: string, user: string, session: HplcSessionWebConfig | undefined, signal?: AbortSignal) {
  const response = await fetch(HPLC_AI_GENERATE_ROUTE, {
    method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system, messages: [{ role: "user", content: user }], maxTokens: 3200, responseFormat: "json",
      ...(session?.apiKey ? { sessionConfig: {
        provider: "deepseek", baseURL: session.baseURL || DEFAULT_BASE_URL, model: session.model || DEFAULT_MODEL, apiKey: session.apiKey,
      } } : {}),
    }),
  });
  const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() as { text?: string; model?: string; provider?: string; error?: string } : undefined;
  if (!response.ok || !json) throw new Error(json?.error || (response.status === 404 ? "本机 AI 桥接服务未启用（网络异常）" : "DeepSeek 请求失败 (HTTP " + response.status + ")"));
  if (typeof json.text !== "string") throw new Error("DeepSeek 返回内容为空（JSON 缺失）");
  return { text: json.text, model: json.model };
}

/** Generate a curve from a natural-language prompt via DeepSeek, falling back to the local parser. */
export async function generateHplcCurveFromPrompt(options: {
  prompt: string;
  dataset: HplcCurveDataset;
  desktopAI?: HplcDesktopAI;
  modelLabel?: string;
  sessionWebConfig?: HplcSessionWebConfig;
  signal?: AbortSignal;
}): Promise<HplcCurveGeneration> {
  const { prompt, dataset, desktopAI, modelLabel, signal } = options;
  if (signal?.aborted) throw abortError();
  if (!prompt.trim()) throw new Error("请输入要生成的曲线描述。");
  if (!dataset.indicators.length) return localResult(prompt, dataset, "当前数据没有可绘制的指标。");
  const system = buildHplcCurveSystemPrompt();
  const user = buildHplcCurveUserPrompt(prompt, dataset);
  let text: string;
  let model = modelLabel;
  try {
    if (desktopAI) {
      const onAbort = () => { void desktopAI.cancel().catch(() => undefined); };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        text = await desktopAI.generate(system, [{ role: "user", content: user }], 3200, undefined, "json");
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    } else {
      const session = options.sessionWebConfig?.apiKey ? options.sessionWebConfig : undefined;
      if (!session) {
        const status = await fetchHplcWebAIStatus(signal);
        if (!status) return localResult(prompt, dataset, "网页模式未连接本机 AI 桥接服务，已使用本地智能解析。可点击“配置 DeepSeek”填写本次会话的 API Key。");
        if (!status.configured) return localResult(prompt, dataset, "未配置 DeepSeek API Key（可设置 DEEPSEEK_API_KEY 环境变量或填写会话 Key），已使用本地智能解析。");
        model = model ?? status.model;
      } else model = model ?? session.model ?? DEFAULT_MODEL;
      const result = await postWebGenerate(system, user, session, signal);
      text = result.text;
      model = result.model ?? model;
    }
  } catch (error) {
    if (signal?.aborted) throw abortError();
    return localResult(prompt, dataset, friendlyReason(error));
  }
  if (signal?.aborted) throw abortError();
  try {
    const plan = validateAndNormalizeCurvePlan(text, dataset);
    const resolved = resolveHplcCurve(dataset, plan.spec);
    if (!resolved.series.length) throw new Error("DeepSeek 方案没有可绘制的序列（不存在）");
    return { resolved, commentary: mergeCommentary(plan.commentary, resolved, model ?? DEFAULT_MODEL) };
  } catch (error) {
    return localResult(prompt, dataset, friendlyReason(error));
  }
}
