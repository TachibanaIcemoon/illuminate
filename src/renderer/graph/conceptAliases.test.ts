import {describe,expect,it} from "vitest";
import type {Paper,Concept} from "../../shared/models";
import {applyTermChoices,termCandidates} from "./conceptAliases";
import {normalizeConcepts,generateGraphEdges,filterConcepts} from "./graphData";

const concept=(name:string,...related:string[]):Concept=>({name,definition:name,related_concepts:related});
const make=(id:string,...concepts:Concept[]):Paper=>({
  id,filename:id+".pdf",title:id,addedAt:1,pageCount:2,lastPage:0,
  notes:"local",isFavorite:false,bookmarks:[],messages:[],reports:{},
  analysis:{concepts,summary:"",model:"fixture",createdAt:0,sourceTruncated:false}
});
const raw=[
  make("first",concept("DFT","结构","密度泛函理论"),concept("结构"),concept("密度泛函理论")),
  make("second",concept("密度泛函理论（DFT）","电荷转移"),concept("电荷转移","密度泛函理论（DFT）")),
  make("third",concept("Density Functional Theory","结构"),concept("无连接节点"))
];
const flatten=(papers:readonly Paper[])=>normalizeConcepts(papers.flatMap(p=>p.analysis!.concepts));

describe("opt-in concept aliases",()=>{
  it("only suggests whole glossary terms and preserves ambiguous case",()=>{
    expect(termCandidates(raw).map(g=>g.key)).toEqual(["DFT"]);
    expect(termCandidates([make("id",concept("mL"),concept("机器学习"),concept("DFT+U"),
      concept("DFT"),concept("特殊密度泛函理论"),concept("密度泛函理论 (MD)"))])).toEqual([]);
    expect(termCandidates(raw)[0].options).toHaveLength(4);
  });
  it("does not modify the original analysis or apply stale choices",()=>{
    expect(applyTermChoices(raw,termCandidates(raw),new Map()).papers).toBe(raw);
    expect(applyTermChoices(raw,termCandidates(raw),new Map([["DFT","not in papers"]])).papers).toBe(raw);
    expect(applyTermChoices([raw[2]],termCandidates([raw[2]]),new Map([["DFT","DFT"]])).aliases.size).toEqual(0);
  });
  it("remaps both endpoints, preserves all sources and suppresses self edges",()=>{
    const before=JSON.stringify(raw);
    const view=applyTermChoices(raw,termCandidates(raw),new Map([["DFT","密度泛函理论"]]));
    const terms=flatten(view.papers);
    expect(view.aliases.get("密度泛函理论")).toContain("DFT");
    expect(view.papers.filter(p=>p.analysis?.concepts.some(c=>c.name==="密度泛函理论"))).toHaveLength(3);
    expect(generateGraphEdges(terms)).toHaveLength(2);
    expect(terms).toHaveLength(4);
    expect(filterConcepts(terms,{query:"DFT",aliases:view.aliases}).map(c=>c.name).sort())
      .toEqual(["结构","密度泛函理论","电荷转移"].sort());
    expect(JSON.stringify(raw)).toBe(before);
  });
});
