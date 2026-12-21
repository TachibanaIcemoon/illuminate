import type {Paper} from "../../shared/models";
import {anonymizeText} from "../../shared/anonymize";
import {normalizeTerm} from "./catalog";
import {aliases} from "./terms";

export interface FindablePaper {
  id:string;
  title:string;
  meta:string;
  hint:string;
  search:string;
  time:number;
  project:boolean;
}

export function paperIndex(papers:readonly Paper[],project:ReadonlySet<string>) {
  return papers.map((p):FindablePaper=>{
    const title=anonymizeText(p.title||"未命名论文");
    const author=p.authors?.[0];
    const meta=anonymizeText([p.year,p.journal,author,p.doi].filter(Boolean).join(" · "));
    const hint=p.attachmentRole==="supplement"||p.parentPaperId?"补充材料":project.has(p.id)?"本项目":"文献库";
    const search=normalizeTerm(anonymizeText([title,p.year,p.journal,p.doi,p.authors?.join(" "),
      p.tags?.join(" "),p.analysis?.concepts.map(c=>c.name).join(" ")].filter(Boolean).join(" ")));
    return {id:p.id,title,meta,hint,search,time:p.addedAt,project:project.has(p.id)};
  }).sort((a,b)=>Number(b.project)-Number(a.project)||b.time-a.time);
}

/** The search dialog never includes private notes, abstracts, file paths or model messages in paper results. */
export function quickLibrary(index:FindablePaper[],query:string,limit=60) {
  const q=normalizeTerm(query);
  if(!q)return index.slice(0,limit);
  const terms=q.split(/\s+/);
  const group=aliases.find(entries=>entries.some(entry=>normalizeTerm(entry)===q));
  const related=group?.map(normalizeTerm).filter(t=>t!==q&&t.length>2)??[];
  const direct:FindablePaper[]=[],others:FindablePaper[]=[];
  for(const p of index){
    if(terms.every(t=>p.search.includes(t)))direct.push(p);
    else if(others.length<limit&&related.some(term=>p.search.includes(term)))others.push(p);
    if(direct.length>=limit)break;
  }
  return [...direct,...others].slice(0,limit);
}
