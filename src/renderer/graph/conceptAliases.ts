import type {Paper} from "../../shared/models";
import {aliases} from "../reading/terms";
import {normalizeTerm} from "../reading/catalog";

export interface TermEntry {
  name:string;
  definition:string;
  papers:string[];
}
export interface TermGroup {
  key:string;
  options:TermEntry[];
}
export interface ConceptView {
  papers:readonly Paper[];
  aliases:ReadonlyMap<string,readonly string[]>;
  displayName:ReadonlyMap<string,string>;
}

// Search expands related phrases as well as synonyms. Only exact glossary names can
// become merge candidates, and short acronyms keep their case (e.g. ML and mL).
const glossary=new Map<string,string>();
const lookupKey=(text:string)=>{
  const raw=text.normalize("NFKC").trim();
  return /^[A-Za-z-]{1,5}$/.test(raw) ? raw : normalizeTerm(raw);
};
for(const group of aliases){
  for(const alias of group)glossary.set(lookupKey(alias),group[0]);
}

function candidate(name:string){
  const key=lookupKey(name);
  const standalone=glossary.get(key);
  if(standalone)return standalone;
  const pair=name.normalize("NFKC").match(/^(.+?)\s*\(([^()]+)\)$/);
  if(pair){
    const long=glossary.get(lookupKey(pair[1]));
    if(long&&glossary.get(lookupKey(pair[2]))===long)return long;
  }
  return undefined;
}

export function termCandidates(papers:readonly Paper[]):TermGroup[] {
  const groups=new Map<string,Map<string,TermEntry>>();
  for(const paper of papers){
    const seen=new Set<string>();
    for(const item of paper.analysis?.concepts??[]){
      const name=item.name.trim();
      if(seen.has(name))continue;
      seen.add(name);
      const key=candidate(name);
      if(!key)continue;
      const group=groups.get(key)??new Map<string,TermEntry>();
      const entry=group.get(name)??{name,definition:item.definition.trim(),papers:[]};
      entry.papers.push(paper.title);
      group.set(name,entry);groups.set(key,group);
    }
  }
  return [...groups].filter(([,g])=>g.size>1).map(([key,group])=>({
    key,options:[...group.values()].sort((a,b)=>b.papers.length-a.papers.length||a.name.length-b.name.length||a.name.localeCompare(b.name))
  })).sort((a,b)=>b.options.length-a.options.length||a.key.localeCompare(b.key));
}

/** Re-key both ends of existing relations only. Edges are never inferred from shared text. */
export function applyTermChoices(papers:readonly Paper[],groups:readonly TermGroup[],choices:ReadonlyMap<string,string>):ConceptView {
  const displayName=new Map<string,string>();
  const names=new Map<string,string[]>();
  for(const {key,options} of groups){
    const canonical=choices.get(key);
    if(!canonical||!options.some(opt=>opt.name===canonical))continue;
    const alternatives=options.map(opt=>opt.name).filter(n=>n!==canonical);
    if(!alternatives.length)continue;
    names.set(canonical,alternatives);
    for(const name of alternatives)displayName.set(name,canonical);
  }
  if(!displayName.size)return {papers,aliases:names,displayName};
  const label=(name:string)=>displayName.get(name.trim())??name.trim();
  const display=papers.map(paper=>{
    const {analysis}=paper;
    if(!analysis?.concepts.length)return paper;
    const concepts=analysis.concepts.map(concept=>{
      const name=label(concept.name);
      const related=(concept.related_concepts??[]).map(label).filter(t=>t!==name);
      return {...concept,name,related_concepts:[...new Set(related)]};
    });
    return {...paper,analysis:{...analysis,concepts}};
  });
  return {papers:display,aliases:names,displayName};
}
