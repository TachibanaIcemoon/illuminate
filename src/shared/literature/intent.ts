
export const defaultPaperCount = 12;

function numberOf(value:string) {
  if (/^\d+$/.test(value)) return Number(value);
  let total=0, section=0, digit=0;
  for (const c of value.replaceAll("两","二").replaceAll("〇","零")) {
    const n="零一二三四五六七八九".indexOf(c);
    if (n>=0) digit=n;
    else if (c==="万") {total+=(section+digit)*10000;section=digit=0;}
    else {section+=(digit||1)*(c==="十"?10:c==="百"?100:1000); digit=0;}
  }
  return total+section+digit;
}
const quantity=/(?<![第\d.])(\d+|[零〇一二三四五六七八九十百千万两]+)\s*(?:篇|份(?=论文|文献)|本(?=论文|文献)|条(?=文献|论文|结果|记录|题录)|(?:research\s+|recent\s+|relevant\s+|review\s+|academic\s+|original\s+|peer-reviewed\s+)*(?:papers?|articles?|studies|publications?|references?|results?)\b)|(?:数量|篇数|条数|返回|列出|给我|要|top\s*|limit\s*[:=]?\s*)\s*(\d+|[零〇一二三四五六七八九十百千万两]+)\s*(?:个(?=结果|文献|论文)|条|(?=$|[,，。！!?？]|\s+(?!年|至|到|[-–])))/gi;
export function requestedPaperCount(text:string) {
  const matches=Array.from(text.normalize("NFKC").matchAll(quantity));
  const last=matches.at(-1);
  if(!last)return;
  const n=numberOf(last[1]||last[2]);
  return Number.isSafeInteger(n)&&n>0?n:undefined;
}
export function paperCount(text:string,explicit?:number) {
  if(explicit!==undefined) {
    if(!Number.isSafeInteger(explicit)||explicit<1)throw Error("篇数须为正整数。");
    return explicit;
  }
  return requestedPaperCount(text)??defaultPaperCount;
}
export function withoutPaperCount(text:string) {
  return text.normalize("NFKC").replace(quantity," ").replace(/\s+/g," ").trim();
}
export function paperURL(record:{url?:string;doi?:string}) {
  for (const raw of [record.url, record.doi && "https://doi.org/"+record.doi]) {
    if(!raw) continue;
    try {
      const u=new URL(raw);
      if (u.protocol==="http:" && !u.port)u.protocol="https:";
      if (u.protocol==="https:"&&!u.username&&!u.password&&!u.port)return u.href;
    } catch { /* Invalid legacy URL. Try the DOI. */ }
  }
}
