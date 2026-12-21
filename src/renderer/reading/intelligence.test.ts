import {describe,expect,it,vi} from "vitest";
import type {Paper} from "../../shared/models";
import {readingIntent} from "./intent";
import {smartPapers,expandSearch,classifySelection,checkedSuggestions,proposalInput,groupSize} from "./intelligence";
import {applyCatalogChange} from "./catalog";
import {modelText,type ReadingJob} from "./readingModel";

const base:Paper={id:"article",title:"Density functional theory in practice",filename:"never-send.pdf",
  pageCount:2,addedAt:2,lastPage:0,isFavorite:false,notes:"private notes",
  bookmarks:[],reports:{},messages:[],analysis:{model:"mock",createdAt:1,sourceTruncated:false,
    summary:"summary sentinel",concepts:[{name:"催化剂",definition:"example"}]}};
const second:Paper={...base,id:"report",title:"DFT for interfaces",tags:["已读"],notes:"",analysis:undefined};
const stray:Paper={...second,id:"stray",title:"XDFTnoise"};
const job=(ask:ReadingJob["ask"]):ReadingJob=>({ask,progress:vi.fn(),signal:new AbortController().signal});
const result={id:"P1",basis:"催化剂",tags:["材料","催化剂","催化剂"],relevance:"直接相关",reason:"用于检索"};

describe("topic matching",()=>{
  it("links English and Chinese terms locally without matching embedded abbreviations",()=>{
    expect(smartPapers([base,second,stray],"DFT").map(p=>p.paper.id)).toEqual(["report","article"]);
    expect(smartPapers([base,second,stray],"密度泛函理论").map(p=>p.paper.id).sort()).toEqual(["article","report"]);
    expect(smartPapers([base,second,stray],"catalyst")[0].matches).toContain("催化剂");
    expect(smartPapers([base,second,stray],"未知术语")).toEqual([]);
    expect(smartPapers([base,second],"未知术语",["interfaces"])[0].paper.id).toEqual("report");
  });
  it("keeps AI expansion limited to the search text and discards URLs, DOIs and duplicate keywords",async()=>{
    const suggested=["DFT","界面","Interfaces","INTERFACES","https://example.com","10.1234/x",13,"<b/>"];
    const ask=vi.fn(async()=>JSON.stringify({terms:suggested}));
    expect(await expandSearch("DFT",job(ask))).toEqual(["界面","Interfaces"]);
    expect(ask).toHaveBeenCalledWith(expect.any(String),{query:"DFT"},800);
    await expect(expandSearch(" ",job(ask))).rejects.toThrow();
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("does not confuse existing local searches, classification and online literature requests",()=>{
    expect(readingIntent("在我的文献库里语义搜索 密度泛函理论")).toMatchObject({view:"library",related:true,prompt:"密度泛函理论"});
    expect(readingIntent("请给我勾选的论文推荐标签")).toMatchObject({scope:"selected",organize:true});
    expect(readingIntent("不联网，在本地文献库检索溶剂")).toMatchObject({offline:true,related:true});
    expect(readingIntent("搜索最新的密度泛函理论文献")).toBeUndefined();
  });
});

describe("reviewable library classification",()=>{
  it("sends scoped titles and terms only unless summaries are explicitly enabled",()=>{
    expect(proposalInput([base],false)).toEqual([{id:"P1",title:base.title,concepts:["催化剂"]}]);
    expect(proposalInput([base],true)[0].summary).toBe("summary sentinel");
    expect(JSON.stringify(proposalInput([base],true))).not.toMatch(/private|never-send|article|example/);
    expect(proposalInput([{...base,title:String.raw`Scan C:\Users\me\local.pdf`}],false)[0].title).not.toContain("local.pdf");
    expect(modelText("See https://doi.org/10.0000/demo and p. 4")).toContain("and p. 4");
    expect(()=>modelText("API key: testing")).toThrow(/凭据/);
  });
  it("ignores unverified titles, mismatched sources, duplicate rows and out-of-scope ids",()=>{
    const items=[result,result,{...result,id:"P2"},{...result,id:"outside"},{...result,id:"P2",basis:"miscellaneous"}];
    expect(checkedSuggestions({items},[base,second],false,true)).toEqual([
      {...result,id:base.id,title:base.title,tags:["材料","催化剂"]},
    ]);
    expect(checkedSuggestions({items:[{...result,basis:"summary sentinel"}]},[base],false,false)).toEqual([]);
    expect(checkedSuggestions({items:[{...result,relevance:"unknown"}]},[base],true,true)[0].relevance).toBe("待核对");
    expect(checkedSuggestions({items:[{...result,tags:["a,b","https://example.com","<b>"]}]},[base],false,true)).toEqual([]);
  });
  it("keeps reviewed tags distinct per paper and never replaces existing tags",()=>{
    const papers=applyCatalogChange([base,second,stray],new Set(["article","report"]),{
      kind:"curated",tags:new Map([["article",["DFT"]],["report",["表面"]]])},[]);
    expect(papers.map(p=>p.tags)).toEqual([["DFT"],["已读","表面"],["已读"]]);
    expect(second.tags).toEqual(["已读"]);
  });
  it("never reuses ids from another batch and reports partial results on cancellation",async()=>{
    const selected=Array.from({length:groupSize+1},(_,i)=>({...base,id:String(i)}));
    const ask=vi.fn(async()=>JSON.stringify({items:[result]}));
    const publish=vi.fn();
    const tags=await classifySelection(selected,"",false,job(ask),publish);
    expect(tags.map(v=>v.id)).toEqual(["0",String(groupSize)]);
    expect(publish).toHaveBeenCalledTimes(2);
    const ctrl=new AbortController();
    const interrupt=vi.fn(()=>ctrl.abort());
    await expect(classifySelection(selected,"",false,{...job(ask),signal:ctrl.signal},interrupt)).rejects.toThrow();
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(3);
  });
});
