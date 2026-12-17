import { isIP } from "node:net";
import { createHash } from "node:crypto";
import type { CampusProfile, CampusStatus } from "../src/shared/literature/types.js";
import { cleanDisplayDoi, normalizeDoi } from "../src/shared/literature/dedup.js";

export const defaultCampus: CampusProfile = { portal:"https://ds.carsi.edu.cn/" };
export const campusPDFLimit=100*1024*1024;
export const campusPageLimit=3*1024*1024;
export type CampusCode = "login"|"access"|"page"|"limit"|"offline"|"format"|"wrong-paper"|"address"|"timeout"|"portal";
const captions: Record<CampusCode,string>={
  login:"需要在学校或出版商页面完成机构登录，请登录后继续。",
  access:"该平台未授予全文访问权限。请核对学校订阅范围。",
  page:"页面未提供可直接保存的 PDF。请在原文页核对全文入口。",
  limit:"网站要求暂停访问。已停止本次自动请求，请稍后再试。",
  offline:"无法连接文献网站，请检查网络或学校代理。",
  format:"响应不是有效的全文 PDF，或文件超出大小限制。",
  "wrong-paper":"原文页标注的 DOI 与请求不一致，已停止保存。",
  address:"此地址不能用于学校访问。请使用官方 HTTPS 网址。",
  timeout:"访问全文超时，请稍后重试。",
  portal:"学校入口未能通过「快速跳转」打开论文。请确认登录状态，或在设置中改用学校提供的链接模板。",
};
export class CampusError extends Error {
  constructor(readonly code:CampusCode) { super(captions[code]); }
}

export interface CampusGateway {
  state(saved?:CampusProfile):CampusStatus;
  identity?():string|undefined;
  download(doi:string,profile:string,signal:AbortSignal):Promise<{bytes:Uint8Array;host:string}>;
  dispose():void;
}

export function schoolUrl(value: string, base?:URL):URL {
  if(typeof value!=="string" || !value.trim() || value.length>8192 || /[\u0000-\u001f\\]/.test(value))throw new CampusError("address");
  let url:URL;
  try {url=new URL(value,base);} catch {throw new CampusError("address");}
  const host=url.hostname.toLowerCase().replace(/\.$/,"");
  if(url.protocol!=="https:" || url.username || url.password || isIP(host.replace(/^\[|\]$/g,"")) ||
    host.length>253 || !host.includes(".") || /(?:^|\.)(?:localhost|invalid|internal|local|lan|home|onion)$/i.test(host))
    throw new CampusError("address");
  return url;
}

export function checkedProfile(value:CampusProfile):CampusProfile {
  const portal=schoolUrl(value?.portal);
  if(portal.search||portal.hash||portal.href.length>750) throw Error("请填写学校公开登录入口，不要粘贴含票据或参数的登录回调链接。");
  const resolver=value?.resolver?.trim();
  if(!resolver)return {portal:portal.href,...(value.quickJump===true?{quickJump:true}:{})};
  if (resolver.length>800 || (resolver.match(/\{url\}|\{doi\}/g)??[]).length!==1 ||
    !/^https:\/\/[^/?#{}]+\//i.test(resolver)) throw Error("请填入校方提供的 HTTPS 代理模板，含一个 {url} 或 {doi}。");
  const templated=schoolUrl(resolver.replace(/\{url\}|\{doi\}/,"example"));
  if (templated.hash || [...templated.searchParams].some(([k,v])=>/pass|secret|token|ticket|session|auth|key|saml|user/i.test(k)||v.length>160))
    throw Error("代理模板不能包含账号、凭据或会话信息。");
  return {portal:portal.href,resolver};
}

export function profileKey(profile:CampusProfile) {
  return createHash("sha256").update(JSON.stringify(checkedProfile(profile))).digest("hex");
}

export function articleAddress(raw:string,profile:CampusProfile):URL {
  const doi=cleanDisplayDoi(raw);
  if(!/^10\.\d{4,9}\/[^\s<>"\\]{1,450}$/i.test(doi) || doi.split("/").some(s=>s==="."||s===".."))
    throw Error("学校通道需要有效 DOI。");
  const target="https://doi.org/"+doi.split("/").map(encodeURIComponent).join("/");
  return schoolUrl(profile.resolver?.replace("{url}",encodeURIComponent(target)).replace("{doi}",encodeURIComponent(doi))??target);
}

export function checkPdf(bytes: Uint8Array): boolean {
  if(bytes.length<12 || bytes.length>campusPDFLimit)return false;
  const header=Buffer.from(bytes.subarray(0,20)).toString("latin1");
  const end=Buffer.from(bytes.subarray(-4096)).toString("latin1");
  return /^\s*%PDF-\d\.\d/.test(header) && end.includes("%%EOF");
}

function attributes(tag:string) {
  const data=new Map<string,string>();
  for(const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)){
    const v=(match[2]??match[3]??match[4]??"").trim().replace(/&amp;|&#38;|&#x26;/gi,"&");
    data.set(match[1].toLowerCase(),v);
  }
  return data;
}

function isAuth(url:URL) {
  return /^(?:login|idp|sso|auth|passport|accounts)\./i.test(url.hostname) ||
    /\/(?:sign[-_]?in|login|signin|authenticate|shibboleth\.sso|saml2?|oauth2?|captcha)(?:\/|$)/i.test(url.pathname);
}

/** Only take information explicitly published on this article's page. No inferred PDF paths. */
export function pdfLinks(html:string, page:URL, doi:string):URL[] {
  const source=html.replace(/<!--[\s\S]*?-->|<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  if(/<input\b[^>]*\btype\s*=\s*["']?password\b|<title[^>]*>[^<]*(?:统一身份认证|请登录|sign in|log in|access denied|captcha|access check)/i.test(source))
    throw new CampusError("login");
  const metadata:string[]=[], links:string[]=[];
  const pdfLabel=/^(?:pdf|view (?:full text )?pdf|download (?:article |full text )?pdf|full text pdf|pdf全文|下载全文|下载pdf|查看pdf)(?:\s*\([^)]{1,20}\))?$/i;
  const declared:string[]=[];
  for(const match of source.matchAll(/<(meta|link|a)\s[^>]{1,8192}>/gi)) {
    const data=attributes(match[0]);
    const type=match[1].toLowerCase(), name=(data.get("name")??data.get("property"))?.toLowerCase();
    const href=data.get("href"), content=data.get("content");
    if(type==="meta" && content){
      if(name==="citation_doi" || name==="prism.doi")declared.push(normalizeDoi(content));
      if(name==="citation_pdf_url")metadata.push(content);
    }
    if(!href || /supplement|supporting information|补充材料/i.test(match[0]))continue;
    // Some journal templates supply only a visible link label. Keep the
    // lookahead bounded and never follow competing or third-party links.
    const pos=match.index+match[0].length;
    const label=type==="a"?source.slice(pos,pos+400).match(/^((?:(?!<a[\s>])[\s\S])*?)<\/a\s*>/i)?.[1]
      .replace(/<[^>]+>/g,"").replace(/&nbsp;|\s+/gi," ").trim():undefined;
    if(label && /supplement|supporting information|补充材料/i.test(label))continue;
    if(type==="link" && data.get("type")==="application/pdf" ||
      type==="a" && (data.get("type")==="application/pdf" || pdfLabel.test(data.get("aria-label")??data.get("title")??label??"")))
      links.push(href);
  }
  if(declared.length&&!declared.includes(normalizeDoi(doi)))throw new CampusError("wrong-paper");
  const choices=metadata.length?metadata:links;
  const valid=new Set<string>();
  for(const href of choices){
    let pdf:URL;
    try{pdf=schoolUrl(href,page);}catch{continue;}
    if(pdf.href===page.href || isAuth(pdf))continue;
    const same=pdf.hostname===page.hostname || pdf.hostname.endsWith("."+page.hostname);
    if(!same && !metadata.includes(href))continue;
    if(/(?:supplement|supporting[-_. ]?info|[._-]s\d+\.pdf|\/(?:suppl|suppl_file|si)\/)/i.test(pdf.pathname))continue;
    valid.add(pdf.href);
  }
  if (!metadata.length && valid.size>1) return [];
  return [...valid].slice(0,2).map(url=>new URL(url));
}

export interface CampusReply { status:number; location?:string; contentType:string; bytes:Uint8Array }
export type CampusRead=(url:URL,signal:AbortSignal)=>Promise<CampusReply>;

/** Common publisher formats, restricted to the publisher which served this
 * exact DOI. A login page, access denial or rate limit is always terminal. */
export function publisherPdf(page:URL, value:string):URL|undefined {
  const doi=cleanDisplayDoi(value);
  if(!/^10\.\d{4,9}\/[a-z0-9.()_+:/;-]{1,320}$/i.test(doi) || page.port ||
     page.protocol!=="https:" || page.username || page.password ||
     doi.split("/").some(part=>["",".",".."].includes(part)))return;
  const suffix=doi.slice(doi.indexOf("/")+1);
  const host=page.hostname;
  let path:string;
  if(host==="www.nature.com"&&/^10\.1038\/[a-z0-9._-]+$/i.test(doi))path="/articles/"+suffix+".pdf";
  else if(host==="link.springer.com"&&/^10\.1007\//i.test(doi))path="/content/pdf/"+doi+".pdf";
  else if(host==="pubs.acs.org"&&/^10\.1021\//i.test(doi))path="/doi/pdf/"+doi;
  else if(host==="onlinelibrary.wiley.com"&&/^10\.1002\//i.test(doi))path="/doi/pdfdirect/"+doi;
  else if(host==="www.science.org"&&/^10\.1126\//i.test(doi))path="/doi/pdf/"+doi;
  else if(host==="www.tandfonline.com"&&/^10\.1080\//i.test(doi))path="/doi/pdf/"+doi;
  else if(host==="journals.aps.org"&&/^10\.1103\/[a-z]+\./i.test(doi))path="/"+suffix.split(".")[0].toLowerCase()+"/pdf/"+doi;
  else return;
  return new URL(path,page.origin);
}

async function requestChain(url:URL, read:CampusRead, signal:AbortSignal){
  const visited=new Set<string>();
  for(let n=0;n<9;n++){
    signal.throwIfAborted();
    if(visited.has(url.href))throw new CampusError("login");
    visited.add(url.href);
    const result=await read(url,signal);
    signal.throwIfAborted();
    if(result.status>=300 && result.status<400 && result.location) {
      url=schoolUrl(result.location,url);
      continue;
    }
    if(result.status===429||result.status===503)throw new CampusError("limit");
    if(result.status===401 || result.status===407)throw new CampusError("login");
    if(result.status===403 || result.status===451)throw new CampusError("access");
    if(result.status===408 || result.status===504)throw new CampusError("timeout");
    if(result.status!==200)throw new CampusError("page");
    if(isAuth(url) && !checkPdf(result.bytes))throw new CampusError("login");
    return {url,result};
  }
  throw new CampusError("login");
}

export async function campusArticle(profile:CampusProfile, doi:string, read:CampusRead, signal:AbortSignal,
  throughPortal?:(target:URL)=>Promise<URL>) {
  const article=articleAddress(doi,profile);
  let start=article;
  if(profile.quickJump && !profile.resolver && throughPortal) {
    try {
      const routed=await throughPortal(article);
      if(schoolUrl(routed.href).origin!==schoolUrl(profile.portal).origin)throw new CampusError("address");
      start=routed;
    }catch(cause){
      signal.throwIfAborted();
      if(!(cause instanceof CampusError) || cause.code!=="portal")throw cause;
    }
  }
  const {url,result}=await requestChain(start,read,signal);
  if(checkPdf(result.bytes))return {bytes:result.bytes,host:url.host};
  if(result.bytes.length>campusPageLimit || /pdf/i.test(result.contentType))throw new CampusError("format");
  const html=new TextDecoder().decode(result.bytes);
  const links=pdfLinks(html,url,doi);
  if(!links.length && !profile.resolver && start===article &&
    html.toLowerCase().includes(normalizeDoi(doi)) && !/captcha|access denied|verify you are human/i.test(html)){
    const published=publisherPdf(url,doi);
    if(published&&published.href!==url.href)links.push(published);
  }
  if(!links.length) throw new CampusError("page");
  let failure:unknown;
  for(const pdf of links) {
    try {
      const found=await requestChain(pdf,read,signal);
      if(checkPdf(found.result.bytes))return {bytes:found.result.bytes,host:found.url.host};
      const type=/html/i.test(found.result.contentType)?"login":"format";
      throw new CampusError(type);
    }catch(error){
      signal.throwIfAborted();
      if(error instanceof CampusError && ["login","access","limit","address"].includes(error.code)) throw error;
      failure=error;
    }
  }
  throw failure??new CampusError("page");
}
