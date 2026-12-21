import {shareText} from "../research/shareText";
import type { Paper, PaperFolder } from "../../shared/models";

export type ReadingState = NonNullable<Paper["readingState"]>;
export const statusNames = { inbox: "待读", reading: "在读", done: "已读" } as const;
export const stateOf = (p: Paper): ReadingState => p.readingState ??
  (p.lastPage > 0 || p.bookmarks.length || p.notes.trim() ? "reading" : "inbox");
export type Shelf = "all" | "project" | "favorite" | "supplement" | "duplicates" | ReadingState;
export type Sort = "recent" | "year" | "title";
export type CatalogFilter = { shelf: Shelf; query: string; folder?: string; tag?: string; order: Sort };
export const NO_FOLDER = "@unfiled";

export function normalizeTerm(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[‐‑–—−]/g, "-").replace(/\s+/g," ").trim();
}

export function parseTags(tags: readonly string[]) {
  const distinct = new Map<string,string>();
  for (const tag of tags) {
    const value = tag.trim().replace(/^#+/,"").trim().replace(/\s+/g," ");
    if (!value) continue;
    if (value.length > 48 || /[\x00-\x1f]/.test(value)) throw Error("单个标签应在 48 个字符以内。");
    const key = normalizeTerm(value);
    if (!distinct.has(key)) distinct.set(key,value);
  }
  if (distinct.size > 40) throw Error("每篇文献最多可保留 40 个标签。");
  return [...distinct.values()];
}

export function suggestedTags(p: Paper) {
  const existing = new Set((p.tags ?? []).map(normalizeTerm));
  const suggestions: string[] = [];
  const sorted = [...(p.analysis?.concepts ?? [])].sort((a,b) =>
    (b.related_concepts?.length ?? 0) - (a.related_concepts?.length ?? 0));
  for (const {name} of sorted) {
    const tag = name.trim();
    if (!tag || tag.length > 36 || existing.has(normalizeTerm(tag)) || /[\x00-\x1f,，;；]/.test(tag)) continue;
    suggestions.push(tag);
    existing.add(normalizeTerm(tag));
    if (suggestions.length === 3) break;
  }
  return suggestions;
}

export function doiKey(p: Pick<Paper,"doi">) {
  const value = (p.doi ?? "").replace(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*:\s*)/i,"").trim().toLowerCase();
  return /^10\.\d{4,9}\/[^\s<>]+$/.test(value)&&shareText(value)===value ? value : "";
}

/** Review hints only. A supporting PDF can deliberately share its parent's DOI. */
export function duplicateHints(papers: readonly Paper[]) {
  const grouped = new Map<string, string[]>();
  for (const p of papers) {
    if (p.attachmentRole === "supplement" || p.parentPaperId) continue;
    const title = normalizeTerm(p.title).replace(/[\p{P}\p{Z}]/gu,"");
    const doi = doiKey(p);
    const keys = [doi && "doi:"+doi, title.length >= 8 && "title:"+title];
    for (const key of keys) if (key) {
      const ids = grouped.get(key) ?? [];
      ids.push(p.id);
      grouped.set(key,ids);
    }
  }
  const hints = new Map<string, {basis:"DOI"|"题名"; ids:string[]}>();
  for (const [key,ids] of grouped) if (ids.length>1) {
    for (const id of ids) if (key.startsWith("doi:") || !hints.has(id))
      hints.set(id,{basis:key.startsWith("doi:")?"DOI":"题名",ids});
  }
  return hints;
}

export function paperMatches(p: Paper, shelf: Shelf, project: ReadonlySet<string>,
  duplicates: ReturnType<typeof duplicateHints>) {
  switch (shelf) {
    case "all": return true;
    case "project": return project.has(p.id);
    case "favorite": return p.isFavorite;
    case "supplement": return p.attachmentRole === "supplement" || !!p.parentPaperId;
    case "duplicates": return duplicates.has(p.id);
    default: return stateOf(p) === shelf;
  }
}

export const describePaper = (p:Paper) => [p.title,p.filename,p.doi,p.authors?.join(" "),p.journal,p.year,
  p.tags?.join(" "),p.analysis?.concepts.map(c=>c.name+" "+c.definition).join(" "),p.analysis?.summary,p.notes]
  .filter(Boolean).join(" ");

export function catalogPapers(papers:readonly Paper[], filter:CatalogFilter, project: ReadonlySet<string>,
  duplicates=duplicateHints(papers)) {
  const terms=normalizeTerm(filter.query).split(/\s+/).filter(Boolean);
  const tag=filter.tag && normalizeTerm(filter.tag);
  return papers.filter(p=>{
    if (!paperMatches(p,filter.shelf,project,duplicates)) return false;
    if (filter.folder && (p.folderID ?? NO_FOLDER) !== filter.folder) return false;
    if (tag && !p.tags?.some(t=>normalizeTerm(t)===tag)) return false;
    if (!terms.length) return true;
    const searchable=normalizeTerm(describePaper(p));
    return terms.every(t=>searchable.includes(t));
  }).sort((a,b)=>{
    if (filter.shelf==="duplicates") {
      const keyA=duplicates.get(a.id)?.ids[0] ?? "";
      const keyB=duplicates.get(b.id)?.ids[0] ?? "";
      if (keyA!==keyB) return keyA.localeCompare(keyB);
    }
    return (filter.order==="year" ? (b.year??0)-(a.year??0) :
      filter.order==="title" ? a.title.localeCompare(b.title,"zh-CN") : b.addedAt-a.addedAt);
  });
}

export type MetadataPatch={doi:string;authors?:string[];journal?:string;year?:number;title?:string};
export type PaperChange = {kind:"version";group?:string} | {kind:"metadata";record:MetadataPatch;original:string} | {kind:"status";state:ReadingState} | {kind:"folder";folder?:string} |
  {kind:"tag"|"untag";tags:string[]} | {kind:"favorite";active:boolean} |
  {kind:"suggest"} | {kind:"curated";tags:ReadonlyMap<string,string[]>};

export function applyCatalogChange(papers:readonly Paper[], ids:ReadonlySet<string>, change:PaperChange, folders:readonly PaperFolder[]) {
  if (!ids.size || papers.filter(p=>ids.has(p.id)).length!==ids.size) throw Error("所选论文已变化，请重新选择。");
  if (change.kind==="folder" && change.folder && !folders.some(f=>f.id===change.folder)) throw Error("目标文件夹已移除。");
  return papers.map(p=>{
    if (!ids.has(p.id)) return p;
    switch (change.kind) {
      case "version": {
       if(p.attachmentRole==="supplement"||p.parentPaperId)throw Error("补充材料请保留在原文下。");
       if(change.group&&p.versionGroup&&change.group!==p.versionGroup)throw Error("该文献已归组，请先解除原分组。");
       return {...p,versionGroup:change.group};
      }
      case "metadata": {
        const r=change.record;
        if(change.original!==doiKey(p)||!doiKey(r)||(change.original&&doiKey(r)!==change.original))throw Error("题录已变化，请重新核对 DOI。");
        return {...p,doi:doiKey(r),...(!p.journal&&r.journal?{journal:r.journal.slice(0,1000)}:{}),
          ...(!p.title&&r.title?{title:r.title.slice(0,800)}:{}),
          ...(!p.authors?.length&&r.authors?.length?{authors:r.authors.slice(0,500).map(a=>a.slice(0,300))}:{}),
          ...(!p.year&&r.year&&Number.isInteger(r.year)&&r.year>=1000&&r.year<3000?{year:r.year}:{})};
      }
      case "favorite": return {...p,isFavorite:change.active};
      case "folder": return {...p,folderID:change.folder};
      case "status": return {...p,readingState:change.state};
      case "tag":
      case "curated":
      case "suggest": {
        const tags = change.kind==="suggest" ? suggestedTags(p) :
          change.kind==="curated" ? change.tags.get(p.id) ?? [] : change.tags;
        return tags.length ? {...p,tags:parseTags([...(p.tags??[]),...tags])} : p;
      }
      case "untag": {
        const remove = new Set(change.tags.map(normalizeTerm));
        return {...p,tags:p.tags?.filter(t=>!remove.has(normalizeTerm(t)))};
      }
    }
  });
}

function titleLine(text:string) {
  return shareText(text).replace(/[\x00-\x1f\x7f\u2028\u2029]+/g," ").replace(/\s+/g," ").trim();
}

export function shortCitation(p:Paper) {
  const authors=(p.authors??[]).map(titleLine).filter(Boolean).join(", ");
  const year=p.year?"("+p.year+")":"";
  const doi=doiKey(p);
  return [[authors,year].filter(Boolean).join(" "),titleLine(p.title),titleLine(p.journal??""),
    doi&&"https://doi.org/"+doi].filter(Boolean).map(v=>/[.。?!]$/.test(v)||v.startsWith("https://")?v:v+".").join(" ");
}

// Keep a citation key stable when a paper is exported alone or as part of a batch.
function citationKey(p:Paper) {
  const source=doiKey(p)||normalizeTerm(titleLine(p.title));
  let code=2166136261;
  for(let i=0;i<source.length;i++)code=Math.imul(code^source.charCodeAt(i),16777619);
  return "illuminate"+(p.year||"nd")+"_"+(code>>>0).toString(36);
}

/** Only bibliographic metadata leaves this function. Never include notes, paths or chat history. */
export function bibliography(papers:readonly Paper[], format:"bib"|"ris") {
  const clean=titleLine;
  const used=new Map<string,number>();
  const bib = (s:string)=>clean(s).replace(/[{}\\]/g,"").replace(/[&#%_$]/g,c=>"\\"+c);
  return papers.map(p=>{
    const authors=(p.authors??[]).map(clean).filter(Boolean);
    const doi=doiKey(p);
    const title=clean(p.title || "Untitled");
    if(format==="ris")return ["TY  - "+(p.attachmentRole==="supplement"?"GEN":p.journal?"JOUR":"GEN"),
      "TI  - "+title,...authors.map(a=>"AU  - "+a),p.journal&&"JO  - "+clean(p.journal),
      p.year&&"PY  - "+p.year,doi&&"DO  - "+doi,"ER  - "].filter(Boolean).join("\r\n");
    const fields=[["title",title],["author",authors.join(" and ")],["journal",p.journal??""],
      ["year",p.year?String(p.year):""],["doi",doi]];
    const key=citationKey(p);
    const sequence=(used.get(key)??0)+1;
    used.set(key,sequence);
    return "@"+(p.journal&&p.attachmentRole!=="supplement"?"article":"misc")+"{"+key+(sequence>1?"_"+sequence:"")+",\n"+
      fields.filter(([,v])=>v).map(([key,value])=>"  "+key+" = {"+bib(value)+"}").join(",\n")+"\n}";
  }).join("\r\n\r\n")+"\r\n";
}
