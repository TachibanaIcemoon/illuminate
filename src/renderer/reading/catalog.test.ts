import {describe,expect,it} from "vitest";
import {parseLibraryData} from "../../../electron/library-schema";
import type {Paper} from "../../shared/models";
import {applyCatalogChange,bibliography,catalogPapers,duplicateHints,parseTags,stateOf,suggestedTags,shortCitation} from "./catalog";
const paper:Paper={id:"32000000-0000-4000-8000-000000000001",filename:"lab.pdf",title:"Research paper A",addedAt:1,pageCount:2,lastPage:0,
  notes:"private notes",isFavorite:false,bookmarks:[],messages:[],reports:{},authors:["A & B"],doi:"10.9999/first",year:2025};
const other={...paper, id:"32000000-0000-4000-8000-000000000002",title:"Research paper B",notes:"",lastPage:1,doi:"10.9999/second",year:2026};
describe("library catalogue",()=>{
  it("round-trips tags and state without modifying the old library or notes",()=>{
    const input=parseLibraryData({version:2,papers:[paper,other]});
    expect(input.papers[0]).toEqual(paper);
    const withTags=applyCatalogChange(input.papers,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"tag",tags:[" Catalysis ","catalysis","#组会"]},[]);
    const papers=applyCatalogChange(withTags,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"status",state:"done"},[]);
    const parsed=parseLibraryData({...input,papers});
    expect(parsed.papers[1]).toMatchObject({readingState:"done",tags:["Catalysis","组会"],lastPage:1});
    expect(parsed.papers[0]).toEqual(paper);
    expect(input.papers[1]).toEqual(other);
    expect(applyCatalogChange(papers,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"untag",tags:["CATALYSIS"]},[])[1].tags).toEqual(["组会"]);
  });
  it("rejects invalid metadata and stale selections before writing",()=>{
    for (const bad of [{readingState:"x"},{tags:["32000000-0000-4000-8000-000000000001".repeat(49)]},{tags:[123]}])
      expect(()=>parseLibraryData({version:2,papers:[{...paper,...bad}]})).toThrow();
    expect(()=>parseTags(Array.from({length:41},(_,i)=>String(i)))).toThrow();
    expect(()=>applyCatalogChange([paper],new Set(["32000000-0000-4000-8000-000000000001","missing"]),{kind:"status",state:"done"},[])).toThrow();
    expect(()=>applyCatalogChange([paper],new Set(["32000000-0000-4000-8000-000000000001"]),{kind:"folder",folder:"missing"},[])).toThrow();
  });
  it("keeps duplicate hints separate from related supplements",()=>{
    const clone={...other,doi:"https://doi.org/10.9999/FIRST"};
    const result=duplicateHints([paper,clone,{...paper,id:"si",attachmentRole:"supplement",parentPaperId:"32000000-0000-4000-8000-000000000001"}]);
    expect(result.size).toBe(2);
    expect(result.get("32000000-0000-4000-8000-000000000002")?.basis).toBe("DOI");
    expect(duplicateHints([paper,{...other,title:"  Research paper A."}]).get("32000000-0000-4000-8000-000000000001")?.basis).toBe("题名");
    expect(duplicateHints([paper,other]).size).toBe(0);
  });
  it("ranks and filters within the chosen scope and keeps checked ids separate",()=>{
    const all=[paper,{...other,tags:["Material"]}];
    expect(stateOf({...paper,notes:""})).toBe("inbox");
    expect(stateOf(other)).toBe("reading");
    expect(catalogPapers(all,{shelf:"project",order:"year",query:""},new Set(["32000000-0000-4000-8000-000000000001"]))).toEqual([paper]);
    expect(catalogPapers(all,{shelf:"all",order:"year",query:""},new Set())[0].id).toBe("32000000-0000-4000-8000-000000000002");
    expect(catalogPapers(all,{shelf:"all",order:"title",query:"2026 10.9999",tag:"material"},new Set())).toHaveLength(1);
  });
  it("suggests new concepts without writing them silently",()=>{
    const result=suggestedTags({...paper,tags:["DFT"],analysis:{concepts:[{name:"dft",definition:""},{name:"水合",definition:""}],
      summary:"",model:"fixture",createdAt:0,sourceTruncated:false}});
    expect(result).toEqual(["水合"]);
  });
  it("offers a short citation and consistent keys without collisions in the same file",()=>{
    expect(shortCitation(paper)).toEqual("A & B (2025). Research paper A. https://doi.org/10.9999/first");
    const key=(p:Paper[])=>[...bibliography(p,"bib").matchAll(/@\w+\{(\w+),/g)].map(m=>m[1]);
    expect(key([other,paper])[1]).toBe(key([paper])[0]);
    expect(new Set(key([other,paper,{...paper,id:"other"}])).size).toEqual(3);
    expect(shortCitation({...paper,authors:["A\nB"],title:"Title."})).not.toMatch(/[\r\n]|\.\./);
  });
  it("exports metadata only and blocks line injection",()=>{
    const p={...paper,title:"One\nER  - injected",journal:"Journal A",authors:["A & B","C"]};
    const bib=bibliography([p],"bib"),ris=bibliography([p],"ris");
    expect(bib).toContain("A \\& B and C");
    expect(ris).toContain("DO  - 10.9999/first");
    expect(ris.match(/^ER  -/gm)).toHaveLength(1);
    expect(bib+ris).not.toMatch(/lab\.pdf|private notes/);
  });
});
