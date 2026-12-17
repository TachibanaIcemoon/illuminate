import { articleProvider, articleSources } from "./articleProvider.js";
import type { LiteratureDownloadAttempt, LiteratureDownloadTask } from "./types.js";

type Failure = NonNullable<LiteratureDownloadTask["failureClass"]>;
type Evidence = Pick<LiteratureDownloadTask,"attempts"|"failureClass"|"error"|"useEntitledAccess"> & {doi?:string};

/** Old downloads sometimes have only the CLI's generic fallback message.
 * Use structured attempts first. Skipped routes are not HTTP errors. */
export function classifyDownloadFailure(attempts: readonly LiteratureDownloadAttempt[], message=""): Failure {
  const failed=attempts.filter(a=>a.status==="error");
  const detail=[message,...failed.map(a=>(a.code??"")+" "+a.message)].join(" ");
  if (/timeout_waiting_user|needs_user|login|sign[ -]?in|unauthori[sz]ed|\b401\b|需要登录|需认证/i.test(detail)) return "needs_user";
  if (/rate.?limit|\b429\b|\b5\d\d\b|network|timeout|timed out|econn|fetch failed|超时|网络|连接失败/i.test(detail)) return "external";
  if (/no_access|paywall|forbidden|\b403\b|not entitled|no open|订阅权限/i.test(detail)) return "no_access";
  if (/unsupported|不支持/i.test(detail)) return "unsupported";
  if (attempts.length && !failed.length && attempts.every(a=>a.status==="skipped")) return "no_access";
  return "unknown";
}

export function downloadIssue(task: Evidence) {
  const attempts=task.attempts??[];
  const kind=task.failureClass && task.failureClass!=="unknown" ? task.failureClass :
    classifyDownloadFailure(attempts, task.error);
  const provider=articleProvider(task.doi?.toLowerCase() ?? "");
  const entitlement=attempts.find(a=>a.stage==="entitled_access");
  const institutionUnavailable=!!task.useEntitledAccess && !!entitlement &&
    /backend unavailable|not installed|not configured|extension missing|未安装|未配置|不可用/i.test(entitlement.message);
  const institutionOff=!task.useEntitledAccess || entitlement?.status==="skipped";
  const details:string[]=[];
  if (institutionUnavailable) details.push("已请求机构访问，但订阅服务不可用，未能核验学校权限。");
  else if (institutionOff) details.push("本次未使用机构订阅。");
  if (attempts.some(a=>a.stage==="publisher_api" && a.status==="skipped" &&
    /ELSEVIER_API_KEY not configured/i.test(a.message))) details.push("未配置 Elsevier API Key。");
  if (attempts.some(a=>a.stage==="unpaywall" && /email not configured/i.test(a.message))) {
    details.push("Unpaywall 未返回公开链接，或未配置联系邮箱。");
  }
  // Do not infer subscription coverage from a disabled backend, a redirect,
  // or a server rejecting our client. Old records have no provider attempt.
  const direct=attempts.find(a=>a.status==="error" && articleSources[a.stage] && a.code);
  const html=attempts.some(a=>a.status==="error" && /returned an HTML|html challenge|返回.*网页/i.test(a.message));
  const unsupportedLink=attempts.some(a=>a.status==="error" && a.code==="unsupported_link");
  const oldRoute=provider && !attempts.some(a=>a.stage===provider) && (kind==="no_access" || html || unsupportedLink);
  const titleByClass = {
    no_access: institutionUnavailable ? "未取得公开 PDF，机构通道不可用" :
      institutionOff ? "未找到可直接下载的公开 PDF" : "当前来源未提供可下载的全文",
    needs_user: "需要登录或完成机构认证",
    external: "下载服务暂不可用或请求超时",
    unsupported: "此来源暂不支持自动下载",
    unknown: "未取得可用 PDF",
  };
  let title=titleByClass[kind];
  let next=kind==="external" ? "请稍后重试。" : kind==="needs_user" ?
    "请在浏览器完成认证后重试。" : kind==="no_access" && institutionOff && !institutionUnavailable ?
      "如有订阅，可勾选「机构访问」后重试，或点击题名查看原文。" : "请点击题名查看原文，或在下载列表核对来源。";
  let preferOriginal=false;
  if (oldRoute && provider) {
    title=unsupportedLink ? "旧版未识别 "+articleSources[provider]+" 的下载地址" :
      html ? "上次收到网页，未取得 PDF" : "上次未找到可用的 PDF 直链";
    next=provider==="researchsquare" ? "现已支持按 DOI 下载对应版本的预印本，无需学校登录。" :
      "可重试"+articleSources[provider]+"。";
  } else if (direct) {
    const name=articleSources[direct.stage];
    const status=direct.message.match(/\bHTTP (?:403|401)\b/)?.[0];
    const outcomes:Record<string,string>={
      site_denied:name+" 拒绝自动下载"+(status?"（"+status+"）":""),
      site_html:name+" 返回网页，未取得 PDF",
      link_unavailable:name+" 的下载链接不可用",
      source_mismatch:name+" 的文件与题录无法核对",
      invalid_pdf:name+" 未返回可校验的 PDF",
      unsupported_link:"暂不支持自动获取，请到原文页查看 PDF",
      source_busy:name+" 暂时无法连接或请求超时",
      file_error:"文件未保存，请检查下载目录和剩余空间",
    };
    title=outcomes[direct.code!] ?? title;
    preferOriginal=!["source_busy","file_error"].includes(direct.code!);
    next=direct.code==="unsupported_link" ? "点击「打开原文」，在网站下载 PDF 后可拖入对话。" :
      preferOriginal ? "请打开原文查看下载选项。" : direct.code==="source_busy" ? "请稍后重试。" : "检查后重试。";
  } else if (html) {
    title="来源返回网页，未取得 PDF";
    next="请打开原文，按网站提示操作。";
    preferOriginal=true;
  }
  const campus=attempts.find(a=>a.stage==="campus"&&a.status==="error");
  if(campus) return {kind,title:campus.message,details:[],next:campus.code==="login"?
    "点击授权并重试，在出版商选择学校完成认证。":campus.code==="limit"?"请遵守平台访问频率要求。":"可打开原文检查访问条件。",
    institutionUnavailable:false,preferOriginal:campus.code!=="limit",retrySource:undefined};
  return {kind,title,details,next,institutionUnavailable,preferOriginal,retrySource:oldRoute && provider ? articleSources[provider] : undefined};
}
