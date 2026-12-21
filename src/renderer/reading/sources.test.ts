import {describe,it,expect,vi} from "vitest";
import type {Paper} from "../../shared/models";
import {confirmSources,newCoverage,passageCandidates,ReadingIndex,reference,sampled,textWindows,type DocumentText} from "./sources";
import {groundedFigures,literalInQuote,proofFor} from "./proofs";
import {canonicalTerm,queryTerms,scoreText} from "./terms";
import {jointMarkdown,jointProofs,jointReading,readingCalls,verifyClaims} from "./joint";
import type {ReadingJob} from "./readingModel";

const paper=(id:string):Paper=>({id,title:"test "+id,pageCount:3,filename:"private-location.pdf",addedAt:1,lastPage:0,
  notes:"do not send this",bookmarks:[],isFavorite:false,messages:[],reports:{}});
const a=paper("A"),b=paper("B");
const ref=reference(a);
const quote="Measurements with catalyst X at -35 C for 2 hours gave 0.8% yield.";
const other="A calculation with PBE required 450 eV.";
const doc:DocumentText={pages:[{page:1,text:"Intro"},{page:2,text:quote},{page:3,text:other}],pageCount:3,truncated:false,fingerprint:"test"};
const pool=passageCandidates(ref,doc,0,"yield","answer",4);
const source=pool.find(s=>s.page===2)!;
const proof={ref,page:2,quote};
const ai={read:vi.fn()};
const signal=new AbortController().signal;
const index=new ReadingIndex();
vi.spyOn(index,"load").mockImplementation(async p=>({...doc,fingerprint:p.id,pages:doc.pages.map(t=>({...t,text:t.text+" Item "+p.id}))}));

describe("project reading scope",()=>{
  it("uses bilingual scientific terms and does not match short tokens inside unrelated words",()=>{
    const q=queryTerms("查找密度泛函理论和截断能");
    expect(q.expanded).toContain("dft");
    expect(scoreText("DFT cutoff energy",q).score).toBeGreaterThan(0);
    expect(scoreText("MDFTsim",queryTerms("DFT")).score).toBe(0);
    expect(canonicalTerm("Density functional theory")).toBe("DFT");
    expect(canonicalTerm("Potentially unrelated")).toBe("Potentially unrelated");
  });
  it("retains an overlap without inflating document IDs or crossing pages",()=>{
    const s="Trace the actual method. ".repeat(130);
    const windows=textWindows(s);
    expect(windows.length).toBeGreaterThan(2);
    expect(windows.every(item=>s.includes(item))).toBe(true);
    expect(windows[1]).toContain(windows[0].slice(-100));
    const local=passageCandidates(ref,doc,2,"产率","local",5);
    expect(local).toHaveLength(1);expect(local[0].page).toBe(2);expect(local[0].id).toBe("D3P2S1");
    expect(passageCandidates(ref,doc,0,"不存在的样本","local",5)).toEqual([]);
  });
  it("rejects missing or stale sources and accepts annotation-only changes",async()=>{
    const snapshot=sampled(newCoverage(a),doc,pool);
    await expect(confirmSources([],[snapshot],[proof],index,ai,signal)).rejects.toThrow(/移除/);
    await expect(confirmSources([a],[snapshot],[{...proof,page:1}],index,ai,signal)).rejects.toThrow(/原句/);
    await expect(confirmSources([a],[snapshot],[proof],index,ai,signal)).resolves.toBeUndefined();
  });
});
describe("grounded evidence",()=>{
  it.each([
    ["-35 C","35 C"],["− 35 C","35 C"],["0.8%","8%"],["0.8%","0.8"],["3.14","3"],
    ["1e-5","-5"],["360 K","360"],["1.4 mg/mL","1.4 mg"],["5 h","5"],["3 to 4 h","4 h"],
    ["N2","2"],["0.2 mol %","0.2"],["1e-5","1"],["1.5 × 10^-5","1.5"],["150 mL","50 mL"],["Pt","P"],["CH4","CH"],
  ])("does not let %s become %s",(s,v)=>expect(literalInQuote(s,v)).toBe(false));
  it("checks signs, page identities and complete quote spans",()=>{
    expect(literalInQuote(quote,"-35 C")).toBe(true);
    expect(literalInQuote(quote,"0.8%")).toBe(true);
    const byId=new Map(pool.map(item=>[item.id,item]));
    expect(proofFor({id:source.id,page:2,quote},byId)).toEqual(proof);
    expect(proofFor({id:source.id,page:3,quote},byId)).toBeUndefined();
    expect(proofFor({id:source.id,quote:"35 C for 2 hours"},byId)).toBeUndefined();
    expect(groundedFigures("The yield was 0.8%.",[proof])).toBe(true);
    expect(groundedFigures("The yield was 8%.",[proof])).toBe(false);
    expect(groundedFigures("The test ran at 35 C.",[proof])).toBe(false);
  });
  it("does not accept a number under a different unit, inequality, exponent, or sign",()=>{
    const proof={ref,page:2,quote:"Measured at − 35 °C for 2 hours using 1.5 × 10^-4 mol/L. The barrier was 450 eV. Yield ≤ 82%."};
    for(const text of ["35 °C","2 min","82%","450 K","1.5 mol/L","-4 mol/L","450"]){
      expect(groundedFigures(text,[proof]),text).toBe(false);
    }
    expect(groundedFigures("-35 ℃，反应 2 小时，≤82%，450 eV，浓度 1.5e-4 mol/L",[proof])).toBe(true);
  });
  it("discards unverifiable citations, foreign links, numbers and single-source comparisons",()=>{
    const good={topic:"发现",text:"产率为 0.8%。",evidence:[{id:source.id,quote}]};
    const checked=verifyClaims({claims:[good,{...good,topic:"对比"},{...good,text:"100%"},
      {...good,text:"https://example.invalid"}, {...good,evidence:[{id:"fake",quote}]},
      {...good,evidence:[...good.evidence,{id:"not-in-scope",quote}]}]},pool);
    expect(checked.claims).toHaveLength(1);expect(checked.rejected).toBe(5);
    expect(verifyClaims({claims:[{text:"test",evidence:["F1"]}]},[],checked.claims).claims[0].proofs).toEqual([proof]);
    expect(verifyClaims({claims:[{text:"test",evidence:["F0"]}]},[],checked.claims).claims).toHaveLength(0);
  });
});

describe("multi-paper reading",()=>{
  it("finds local text and avoids any model call",async()=>{
    const ask=vi.fn();
    const result=await jointReading({papers:[a,b],api:ai,index,job:{ask,signal,progress:vi.fn()},
      kind:"local",question:"产率",onUpdate:vi.fn()});
    expect(ask).not.toHaveBeenCalled();
    expect(jointProofs(result).map(p=>p.ref.id)).toEqual(["A","B"]);
    expect(jointMarkdown(result,false)).not.toContain(quote);
  });
  it("never forwards a previous local-only keyword to the provider",async()=>{
    const ask=vi.fn().mockResolvedValue(JSON.stringify({claims:[]}));
    const input={papers:[a],api:ai,index,job:{ask,signal,progress:vi.fn()},onUpdate:vi.fn()};
    const previous=await jointReading({...input,kind:"local",question:"private-local-query"});
    await jointReading({...input,previous,kind:"answer",question:"yield?"});
    expect(ask).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(ask.mock.calls)).not.toContain("private-local-query");
  });
  it("restricts prompts to chosen excerpts, then verifies the summary against prior records",async()=>{
    const papers=Array.from({length:7},(_,i)=>paper("paper"+i));
    const ask:ReadingJob["ask"]=vi.fn(async(_system,payload)=>{
      const value=payload as {records?:unknown[];sources:typeof pool};
      expect(JSON.stringify(value)).not.toMatch(/do not send this|private-location/);
      if(value.records)return JSON.stringify({claims:[{topic:"对比",text:"不同来源均报告了产率。",evidence:["F1","F6"]}]});
      return JSON.stringify({claims:value.sources.filter(s=>s.page===2).map(s=>({text:"报告 0.8%。",evidence:[{id:s.id,quote}]}))});
    });
    const result=await jointReading({papers,api:ai,index,job:{ask,signal,progress:vi.fn()},
      kind:"review",question:"比较各篇产率",onUpdate:vi.fn()});
    expect(ask).toHaveBeenCalledTimes(readingCalls(7,"review"));
    expect(result.claims).toHaveLength(7);expect(result.summary[0].proofs).toHaveLength(2);
    const text=jointMarkdown(result);
    expect(text).toContain("PDF 第 2 页");expect(text).toContain("跨批综合");
    expect(text).not.toContain("private-location");
  });
  it("keeps verified batches if a later service call drops",async()=>{
    const papers=Array.from({length:11},(_,i)=>paper("group"+i));
    const ask=vi.fn().mockResolvedValueOnce(JSON.stringify({claims:[{text:"0.8%",evidence:[{id:source.id,quote}]}]}))
      .mockRejectedValueOnce(new Error("401 password=PRIVATE"));
    const result=await jointReading({papers,api:ai,index,job:{ask,signal,progress:vi.fn()},kind:"answer",
      question:"Which yield?",onUpdate:vi.fn()});
    expect(result.claims).toHaveLength(1);expect(result.coverage.at(-1)?.state).toBe("cancelled");
    expect(result.warning).not.toContain("PRIVATE");expect(ask).toHaveBeenCalledTimes(2);
  });
});
