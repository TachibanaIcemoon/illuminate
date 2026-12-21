import type { ResearchConversation, ResearchMessage, ResearchToolActivity } from "../research/types";
import { currentMessages, sensitive, privateTurn } from "./contextPolicy";

const archiveLimit = 1_000_000;
const eligible = /^(?:read_paper|read_docx|ocr_scan|read_hplc_batch|import_hplc_archive|plot_hplc_curve|analyze_(?:spectrum|data|molecule|volume)|calculate_math|read_knowledge|read_citation_network|citation_(?:expand|search|compare)|search_literature|read_reaction_project|screen_reaction_conditions|rank_reaction_conditions|spectrum_interpretation)$/;
const secret = /sk-[\w-]{12,}|(?:password|api[-_ ]?key|authorization|access[_ ]?token|密钥|密码|口令|验证码)\s*["']?\s*[:=：]|bearer\s+[\w.-]+|-----BEGIN.{1,30}PRIVATE KEY|[A-Z]:[\\/]Users[\\/]/i;

export function storeReceipt(tool:string, text:string, ok:boolean, excluded=false) {
  const result = text.slice(0, 36_000);
  if (result === text) return { result };
  const originalLength = text.length;
  if (!ok || excluded || !eligible.test(tool) || text.length > archiveLimit || secret.test(text))
    return { result, originalLength };
  // IndexedDB clones the Blob with the conversation, without loading the full text on startup.
  return { result, originalLength, archive:new Blob([text],{type:"text/plain;charset=utf-8"}) };
}

export function canRead(tool:ResearchToolActivity) {
  return tool.state === "complete" && eligible.test(tool.tool) &&
    !secret.test(tool.result) && (!tool.originalLength || tool.archive instanceof Blob) &&
    (!tool.archive || tool.archive.size <= archiveLimit * 4);
}

export const asksForReceipts = (query:string) =>
  /(?:回执|原始结果|工具结果|以前的结果|之前的结果|上(?:一)?次.{0,8}(?:结果|数据|论文)|刚才.{0,8}(?:结果|论文|图谱)|第\s*\d+\s*页|复查原文|回看原文|核对原文|依据哪一页|继续核对)/i.test(query) &&
  !/不(?:用|要|引用|读取|使用).{0,5}(?:回执|历史|之前)/.test(query);

export function accessibleReceipts(messages:ResearchMessage[], active?:string) {
  return messages.flatMap((m,i)=>{
    if(m.role!=="assistant" || m.contextExcluded || m.study?.localOnly ||
        (m.state!=="complete" && !(m.id===active && m.state==="running")))return [];
    const user=messages[i-1];
    if(user?.role==="user" && (user.contextExcluded || privateTurn(user.content) || sensitive(user.content)))return [];
    return (m.tools??[]).filter(canRead).map(tool=>({tool,message:m}));
  });
}

export function receiptCatalogue(messages:ResearchMessage[],query:string, permitted:(tool:string)=>boolean) {
  if (!asksForReceipts(query)) return "";
  const rows = accessibleReceipts(messages).filter(({tool})=>permitted(tool.tool)).slice(-24);
  return rows.length ? "可复查的本对话历史回执（旧快照，不能代替当前数据）：\n" +
    rows.map(({tool},i)=>"R"+(i+1)+" · "+tool.title+" · "+(tool.originalLength??tool.result.length)+" 字符 · ref="+tool.id).join("\n") : "";
}

export function batchSnapshot(raw:string) {
  try {
    const batch=JSON.parse(raw.split("\n数据集统计摘要：",1)[0]);
    if(typeof batch.id==="string" && typeof batch.name==="string" && Number.isSafeInteger(batch.revision))
      return {id:batch.id as string,name:batch.name as string,revision:batch.revision as number,
        samples:typeof batch.sampleCount==="number"?batch.sampleCount:undefined};
  }catch{/* An incomplete result has no verified batch identity. */}
}

export async function readReceipt(thread:ResearchConversation, active:string, question:string,
  args:Record<string,unknown>, check:(name:string)=>void, revision?:(id:string)=>Promise<number|undefined>) {
  const {ref, offset=0, query, page, limit=4000}=args;
  if (typeof ref!=="string" || !ref || ref.length>100 ||
      !Number.isSafeInteger(offset) || Number(offset)<0 || !Number.isSafeInteger(limit) ||
      Number(limit)<1 || Number(limit)>8000 ||
      (query!==undefined && (typeof query!=="string"||!query.trim()||query.length>120)) ||
      (page!==undefined && (!Number.isSafeInteger(page)||Number(page)<1)) ||
      Object.keys(args).some(k=>!["ref","offset","limit","query","page"].includes(k)))
    throw Error("请使用回执目录的 ref，offset 从 0 开始，limit 为 1 至 8000。");
  const match=accessibleReceipts(currentMessages(thread),active)
    .find(({tool,message})=>tool.id===ref && (message.id===active || asksForReceipts(question)));
  if (thread.archivedAt || !match) throw Error("当前对话没有可读取的该回执，请先指定本次或历史工具结果。");
  const {tool,message}=match;
  check(tool.tool);
  const raw=tool.archive?await tool.archive.text():tool.result;
  check(tool.tool);
  if (raw.length>archiveLimit || (tool.originalLength && raw.length!==tool.originalLength) || secret.test(raw))
    throw Error("原回执不可用，请重新核对来源。");
  let start=Number(offset), end=raw.length;
  if (page!==undefined) {
    if(tool.tool!=="read_paper") throw Error("此回执没有论文页码。");
    const marker="[p."+page+"]\n";
    const p=raw.indexOf(marker);
    if(p<0)throw Error("回执没有包含这一页，请打开原论文。");
    const next=raw.slice(p+marker.length).search(/\n(?:\[p\.\d+\]|笔记：)/);
    if(next>=0)end=p+marker.length+next;
    start=Math.max(start,p);
  }
  if (typeof query==="string") {
    const pos=raw.slice(start,end).toLowerCase().indexOf(query.trim().toLowerCase());
    if(pos<0)throw Error("在指定回执范围内未找到此关键词。");
    start+=Math.max(0,pos-Math.min(280,Math.floor(Number(limit)/4)));
  }
  if(start>=end)throw Error("已超出可读取的回执范围。");
  const stop=Math.min(end,start+Number(limit));
  const excerpt=raw.slice(start,stop);
  if(sensitive(excerpt))throw Error("这段回执可能含私人信息，请在本机查看。");
  const batch=tool.tool==="read_hplc_batch"?batchSnapshot(raw):undefined;
  let batchStatus:string|undefined;
  if(batch && message.id!==active) {
    const live=await revision?.(batch.id).catch(()=>undefined);
    check(tool.tool);
    batchStatus=live===undefined?"未能核对当前批次，仅供历史参考":
      live!==batch.revision?"批次已更新至修订 "+live+"，不得用于当前结论，请重新读取":"与当前批次修订一致";
  }
  const paperTitle=tool.tool==="read_paper"?raw.match(/(?:^|\n)论文：([^\n]{1,400})\n/)?.[1]:undefined;
  return JSON.stringify({batchStatus,batchRevision:batch?.revision,title:paperTitle&&!sensitive(paperTitle)?paperTitle:tool.title,ref, historical:message.id!==active, page,
    offset:start, nextOffset:stop<end?stop:undefined, length:raw.length, excerpt});
}
