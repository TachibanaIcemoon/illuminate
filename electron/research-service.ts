import type {
  GitHubReadmeResult,
  ResearchPaperSearchResult,
} from "../src/shared/ipc.js";

const RESPONSE_LIMIT_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "illuminate-Windows (+https://github.com/TachibanaIcemoon/illuminate)";

export async function searchResearchPapers(topicValue:string,customFetch?:typeof fetch,maxResults?:number):Promise<ResearchPaperSearchResult[]>{
  const {searchWebPapers}=await import("./web-literature.js");
  const {records}=await searchWebPapers({query:requiredText(topicValue,"检索主题",500),maxResults},{fetchImpl:customFetch});
  return records.map(({title,abstract,year,url,doi,paperId})=>({title,abstract,year,url,doi,paperId:paperId||doi}));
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

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${label}格式无效。`);
  const result = value.trim();
  if (!result || result.length > maxLength) throw new Error(`${label}格式无效。`);
  return result;
}
