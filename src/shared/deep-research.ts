/** Public, citation-ready material. Neither model commands nor private session state cross this bridge. */
export type ResearchChannel = "papers" | "web";
export interface DeepLookup {
  requestId:string;
  query:string;
  channel:ResearchChannel;
  exclude?:string[];
}
export interface PublicEvidence {
  title:string;
  url:string;
  doi?:string;
  year?:number;
  origin:string;
  kind:"page"|"pdf"|"abstract"|"title";
  text:string;
  page?:number;
  excerptUrl?:string;
}
export interface DeepResponse { sources:PublicEvidence[]; warnings:string[] }

export function safeSearchTerm(value:unknown):value is string {
  return typeof value==="string" && value.trim().length>=2 && value.length<=200 &&
    !/[\u0000-\u001f@\\]|(?:https?|file|data|ftp):|(?:^|\s)\/(?:Users|home|mnt|etc)\/|(?:\b(?:password|secret|cookie|api[_ -]?key|token)\s*[:=]|sk-[\w-]{12,}|github[_-]pat[_-]|gh[pousr]_[a-z0-9]{16,}|-----BEGIN.*PRIVATE KEY)/i.test(value);
}
