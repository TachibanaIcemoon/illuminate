import type { ResearchConversation } from "../research/types";

export const sensitive=(s:string)=>/sk-[a-z0-9_-]{12,}|(?:密码|口令|密钥|验证码|api[-_ ]?key|password|授权码|access[_ ]?token|bearer\s|github[_]pat[_]|-----BEGIN.*PRIVATE KEY)|[A-Z]:[\\/]Users[\\/]|[\w.+-]{1,80}@[\w.-]{1,255}\.\w+/i.test(s);

function words(text:string) {
  const terms=text.slice(0,3000).toLowerCase().match(/[a-z0-9][a-z0-9.-]*|[\u4e00-\u9fff]+/g)??[];
  return [...new Set(terms.flatMap(s=>/^[\u4e00-\u9fff]{3,}$/.test(s)
    ?Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2)):[s]))].filter(t=>t.length>1).slice(0,64);
}
export function ranked<T>(items:T[],query:string,describe:(v:T)=>string) {
  const terms=words(query);
  return items.map(item=>{
    const text=describe(item).toLowerCase();
    return {item,score:terms.reduce((n,t)=>n+(text.includes(t)?Math.min(t.length,10):0),0)};
  }).sort((a,b)=>b.score-a.score);
}

export function currentMessages(t:ResearchConversation){
  return t.messages.slice(t.contextStart??0).filter(m=>!m.sourceProjectID || m.sourceProjectID===t.projectID);
}

export const privateTurn = (q:string) =>
  /不要记|别记|不保存|不记录|仅本次|不加入记忆|仅本地|只用本地|不联网|离线|不调用(?:模型|AI)/i.test(q);
export const skipMemory = (q:string) =>
  /忽略记忆|不使用记忆|不要引用记忆|不要记忆|不引用记忆|不参考(?:之前|历史)|不接续|仅本次|仅本地|不联网|离线/.test(q);
