import type {
  GitHubReadmeResult,
  ResearchPaperSearchResult,
} from "../src/shared/ipc.js";

const RESPONSE_LIMIT_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "illuminate-Windows (+https://github.com/TachibanaIcemoon/illuminate)";

export async function searchResearchPapers(
  topicValue: string,
  customFetch?: typeof fetch,
): Promise<ResearchPaperSearchResult[]> {
  const topic = requiredText(topicValue, "检索主题", 500);
  const fetchImpl=customFetch??fetch;
  if(!customFetch){
    try {
      const {federatedSearchPapers}=await import("./federated-literature.js");
      const response=await federatedSearchPapers({query:topic,maxResults:12});
      if(response.records.length)return response.records.map(({title,abstract,year,url,doi,paperId})=>({
        title,abstract,year,url, paperId:doi||paperId
      }));
    }catch{/* Legacy source remains available on temporary catalog failure. */}
  }
  const endpoint = new URL("https://api.semanticscholar.org/graph/v1/paper/search");
  endpoint.searchParams.set("query", topic);
  endpoint.searchParams.set("limit", "8");
  endpoint.searchParams.set("fields", "paperId,title,abstract,year,url");
  const response = await fetchWithTimeout(
    endpoint,
    { headers: { accept: "application/json", "user-agent": USER_AGENT } },
    fetchImpl,
  );
  if (response.status === 429 || response.status >= 500) {
    const fallback = await searchCrossref(topic, fetchImpl).catch(() => undefined);
    if (fallback?.length) return fallback;
  }
  ensureSuccessful(response, "论文检索");
  const raw = await readLimitedText(response);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new Error("论文检索服务返回了无法解析的数据。 ");
  }
  const root = record(parsed);
  if (!root || !Array.isArray(root.data)) {
    throw new Error("论文检索服务返回的数据结构不完整。 ");
  }
  const results = root.data.slice(0, 8).map((item, index) => parsePaper(item, index));
  if (results.length === 0) {
    throw new Error("没有检索到相关论文，请尝试英文关键词或更宽泛的主题。 ");
  }
  return results;
}

export async function fetchGitHubReadme(
  inputValue: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubReadmeResult> {
  const input = requiredText(inputValue, "GitHub 地址", 4_096);
  let source: URL;
  try {
    source = new URL(input);
  } catch {
    throw new Error("请输入 https://github.com/作者/仓库 格式的地址。 ");
  }
  if (source.protocol !== "https:" || source.hostname.toLowerCase() !== "github.com") {
    throw new Error("请输入 https://github.com/作者/仓库 格式的地址。 ");
  }
  const parts = source.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error("GitHub 地址缺少作者或仓库名称。 ");
  const owner = parts[0];
  const repository = parts[1].endsWith(".git") ? parts[1].slice(0, -4) : parts[1];
  if (![owner, repository].every((part) => /^[A-Za-z0-9_.-]+$/.test(part))) {
    throw new Error("仓库地址包含不支持的字符。 ");
  }
  const endpoint = new URL(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/readme`,
  );
  const response = await fetchWithTimeout(
    endpoint,
    {
      headers: {
        accept: "application/vnd.github.raw+json",
        "user-agent": USER_AGENT,
      },
    },
    fetchImpl,
  );
  ensureSuccessful(response, "GitHub README 获取");
  const text = await readLimitedText(response);
  return { text, url: `https://github.com/${owner}/${repository}` };
}

async function searchCrossref(
  topic: string,
  fetchImpl: typeof fetch,
): Promise<ResearchPaperSearchResult[]> {
  const endpoint = new URL("https://api.crossref.org/works");
  endpoint.searchParams.set("query.bibliographic", topic);
  endpoint.searchParams.set("filter", "type:journal-article");
  endpoint.searchParams.set("rows", "8");
  endpoint.searchParams.set("select", "DOI,title,abstract,issued,URL");
  const response = await fetchWithTimeout(
    endpoint,
    { headers: { accept: "application/json", "user-agent": USER_AGENT } },
    fetchImpl,
  );
  if (!response.ok) return [];
  const root = record(JSON.parse(await readLimitedText(response)) as unknown);
  const items = record(root?.message)?.items;
  if (!Array.isArray(items)) return [];
  const results: ResearchPaperSearchResult[] = [];
  for (const item of items.slice(0, 8)) {
    const source = record(item);
    const title = Array.isArray(source?.title) && typeof source.title[0] === "string" ? source.title[0].trim() : "";
    if (!source || !title) continue;
    const result: ResearchPaperSearchResult = { title };
    if (typeof source.abstract === "string") {
      const abstract = source.abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (abstract) result.abstract = abstract;
    }
    const parts = record(source.issued)?.["date-parts"];
    const year = Array.isArray(parts) && Array.isArray(parts[0]) ? parts[0][0] : undefined;
    if (typeof year === "number" && Number.isInteger(year)) result.year = year;
    if (typeof source.URL === "string") result.url = source.URL;
    if (typeof source.DOI === "string") result.paperId = source.DOI;
    results.push(result);
  }
  return results;
}

async function fetchWithTimeout(
  input: URL,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("请求超时，请稍后重试。 ");
    }
    throw new Error("无法连接远程服务，请检查网络。 ");
  } finally {
    clearTimeout(timeout);
  }
}

function ensureSuccessful(response: Response, action: string): void {
  if (response.ok) return;
  if (response.status === 404) throw new Error(`${action}失败：资源不存在。`);
  if (response.status === 429) throw new Error(`${action}过于频繁，请稍后重试。`);
  if (response.status >= 500) throw new Error(`${action}服务暂时不可用。`);
  throw new Error(`${action}失败（HTTP ${response.status}）。`);
}

export async function readLimitedText(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > RESPONSE_LIMIT_BYTES) {
    throw new Error("远程内容过大，无法载入。 ");
  }
  if(!response.body)return "";
  const reader=response.body.getReader();
  let length=0;
  const chunks:Uint8Array[]=[];
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      length+=part.value.byteLength;
      if(length>RESPONSE_LIMIT_BYTES)throw Error("远程内容过大，无法载入。 ");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks,length).toString("utf8");
  } finally {await reader.cancel().catch(()=>undefined);}
}

function parsePaper(value: unknown, index: number): ResearchPaperSearchResult {
  const source = record(value);
  if (!source || typeof source.title !== "string" || !source.title.trim()) {
    throw new Error(`第 ${index + 1} 条论文检索结果缺少标题。`);
  }
  const result: ResearchPaperSearchResult = { title: source.title.trim() };
  if (typeof source.abstract === "string") result.abstract = source.abstract;
  if (typeof source.year === "number" && Number.isInteger(source.year)) result.year = source.year;
  if (typeof source.url === "string") result.url = source.url;
  if (typeof source.paperId === "string") result.paperId = source.paperId;
  return result;
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${label}格式无效。`);
  const result = value.trim();
  if (!result || result.length > maxLength) throw new Error(`${label}格式无效。`);
  return result;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
