import { describe, expect, it, vi } from "vitest";
import { contextDigest, currentMessages, emptyBook, forkAt, memory, mergeMemories, recall, type Notebook } from "./domain";
import { resolveContinuation, reusableMessages, traceSummary } from "./continuity";
import { readReceipt, receiptCatalogue, storeReceipt } from "./receipts";
import { ResearchDesk } from "./engine";
import { defaultPreferences } from "../../shared/models";
import type { ResearchConversation, ResearchMessage, ResearchToolActivity } from "../research/types";
const q:ResearchMessage={id:"q",role:"user",state:"complete",createdAt:1,content:"项目目标是核对样本 S-7"};
const a:ResearchMessage={...q,id:"a",role:"assistant",content:"结果待核实",reasoning:"NEVER_INCLUDE",study:{
  kind:"search",goal:"核对论文",steps:[],pending:["核对校准"],notices:[],
  sources:[{title:"真实题录",via:"test",doi:"10.1234/s7",verified:true},{title:"候选题录",via:"test",doi:"10.1234/s8"}]}};
const thread:ResearchConversation={id:"source",title:"A",projectID:"A",mode:"workspace",createdAt:1,updatedAt:2,draft:"",messages:[q,a]};
const fresh={...thread,id:"current",messages:[]};
const answer=(m:Partial<ResearchMessage>)=>({...a,study:undefined,...m});
const sample="A".repeat(37000)+"\n[p.9]\nSAMPLE-7 · 42.8%\n[p.10]\nDo not include";
const receipt:ResearchToolActivity={id:"r",title:"测试回执",tool:"read_paper",state:"complete",arguments:"{}",...storeReceipt("read_paper",sample,true)};
const source={...thread,messages:[q,answer({tools:[receipt]})]};
const check=vi.fn();

describe("evidence and continuity",()=>{
  it("compresses long threads using goals, DOI status, measurements, pending facts and failure reasons",()=>{
    const readings=answer({id:"m",hplcBatchResult:{batchID:"b",batchName:"run-23",sampleCount:6,quantifiedCount:3,anomalyCount:1},study:{
      ...a.study!,kind:"review",sources:[],failure:{run:"Q7",round:1,reason:"仪器故障"},
      rounds:{planID:"p",source:"QA",columns:[],samples:[],observed:[{id:"S-7",metrics:{yieldPct:73.5}}],round:2,objectives:["yieldPct"],strategy:"review",
        proposed:["R2-1"],linked:[{run:"S-7",sample:"QA17",revision:8,file:"hidden.csv",product:"product",resultID:"res",batchID:"b"}]}}});
    const messages=[q,a,readings,...Array.from({length:240},(_,i)=>answer({id:"a"+i,content:"文献摘录 "+i+"："+ "A".repeat(350)}))];
    const d=contextDigest(messages,"S-7",16000);
    for(const value of ["项目目标","DOI 已核验","DOI 待核验","10.1234/s7","核对校准","Q7","仪器故障","73.5%","QA17","修订 8","建议组，非实测"])
      expect(d.summary).toContain(value);
    expect(d.summary).not.toMatch(/NEVER_INCLUDE|hidden.csv/);
    expect(d.trace.some(t=>t.messageID==="m")).toBe(true);
    expect(d.tokens).toBeLessThanOrEqual(16000);
  });
  it("keeps credentials, private pairs, incomplete outputs and background instructions out",()=>{
    for(const content of ["仅本次讨论","不联网","我的密码 abc","sample@example.invalid","仅本地"]){
      expect(reusableMessages([{...q,content},a])).toEqual([]);
    }
    expect(reusableMessages([q,answer({contextExcluded:true})])).toEqual([]);
    expect(reusableMessages([q,answer({study:{...a.study!,localOnly:true}})])).toEqual([]);
    expect(reusableMessages([q,answer({jobID:"task"})])).toEqual([]);
    expect(traceSummary(reusableMessages([q,answer({content:"secret",state:"failed"})]),"",500).summary).not.toContain("secret");
  });
  it("only continues explicitly, freezes the endpoint and revalidates after restart, clear, move and archive",()=>{
    const other={...thread,id:"foreign",projectID:"B",updatedAt:20};
    const threads=[thread,other];
    expect(resolveContinuation(fresh,threads,"继续",true)).toBeUndefined();
    expect(resolveContinuation(fresh,threads,"接续上次对话",false)).toBeUndefined();
    const next=resolveContinuation(fresh,threads,"接续上次对话",true)!;
    expect(next.link.threadID).toBe("source");
    const target=structuredClone({...fresh,messages:[q,answer({continuity:next.link})]});
    expect(resolveContinuation(target,[{...thread,messages:[q,a,answer({id:"later",content:"FUTURE"})]}],"新问题",true)?.summary).not.toContain("FUTURE");
    for(const old of [{...thread,archivedAt:1},{...thread,projectID:"B"},{...thread,contextStart:1},{...thread,messages:[q]}])
      expect(resolveContinuation(target,[old],"下一步",true)).toBeUndefined();
    expect(resolveContinuation({...target,contextStart:2},threads,"继续",true)).toBeUndefined();
    expect(resolveContinuation(target,threads,"忽略记忆",true)).toBeUndefined();
    expect(resolveContinuation(target,[other],"继续",true)).toBeUndefined();
    expect(JSON.stringify(next.link)).not.toContain("S-7");
  });
  it("archives only allowed, bounded, non-secret results",()=>{
    for(const name of ["terminal_read_output","terminal_run_command","write_project_file","read_project_file","read_tool_result"])
      expect(storeReceipt(name,sample,true)).not.toHaveProperty("archive");
    for(const data of [sample+"password: private","x".repeat(1000001)])expect(storeReceipt("read_paper",data,true)).not.toHaveProperty("archive");
    expect(storeReceipt("read_paper",sample,false)).not.toHaveProperty("archive");
    expect(storeReceipt("read_paper",sample,true,true)).not.toHaveProperty("archive");
  });
  it("reads a later PDF page from a restored Blob without disclosing the next page or rerunning the tool",async()=>{
    const t=structuredClone(source);
    expect(receipt.result).not.toContain("SAMPLE-7");
    expect(receiptCatalogue(t.messages,"查看之前的结果",()=>true)).toContain("ref=r");
    expect(receiptCatalogue(t.messages,"解释",()=>true)).toBe("");
    expect(receiptCatalogue([{...q,content:"不联网"},...t.messages.slice(1)],"回执",()=>true)).toBe("");
    const result=JSON.parse(await readReceipt(t,"new","回看原文",{ref:"r",page:9,query:"sample-7"},check));
    expect(result.excerpt).toContain("42.8%");
    expect(result.excerpt).not.toContain("Do not include");
    expect(result.historical).toBe(true);
    expect(check).toHaveBeenCalledWith("read_paper");
    const before=JSON.parse(await readReceipt(t,"new","复查回执",{ref:"r",limit:120},check));
    expect(before.nextOffset).toBe(120);
    expect(before.excerpt).toHaveLength(120);
    expect(JSON.stringify(receipt)).not.toContain("SAMPLE-7");
  });
  it("compares old HPLC revisions and marks changed or missing batches as historical",async()=>{
    const result=JSON.stringify({id:"b",name:"Assay",revision:2,sampleCount:4})+"\n数据集统计摘要：\nQA";
    const t={...source,messages:[q,answer({tools:[{...receipt,tool:"read_hplc_batch",archive:undefined,originalLength:undefined,result}]})]};
    const read=async(n?:number)=>JSON.parse(await readReceipt(t,"new","回执",{ref:"r"},check,async()=>n));
    expect((await read(3)).batchStatus).toContain("不得用于当前结论");
    expect((await read(2)).batchStatus).toContain("一致");
    expect((await read()).batchStatus).toContain("未能核对");
    expect(traceSummary(t.messages,"HPLC",500).summary).toContain("修订 2");
  });
  it("rejects out-of-scope and forged references, cleared history, invalid ranges and disabled skills",async()=>{
    for(const args of [{ref:"x"},{ref:"r",offset:-1},{ref:"r",page:2},{ref:"r",query:"not found"},{ref:"r",limit:8001},{ref:"r",projectID:"B"}])
      await expect(readReceipt(source,"new","回执",args,check)).rejects.toThrow();
    await expect(readReceipt(source,"new","不使用历史回执",{ref:"r"},check)).rejects.toThrow();
    for(const t of [{...source,archivedAt:1},{...source,contextStart:2},{...source,messages:source.messages.map(m=>({...m,sourceProjectID:"B"}))}])
      await expect(readReceipt(t,"new","回执",{ref:"r"},check)).rejects.toThrow();
    await expect(readReceipt(source,"new","回执",{ref:"r"},()=>{throw Error("权限改变");})).rejects.toThrow("权限改变");
    expect(currentMessages(forkAt({...source,contextStart:2},1,"branch"))).toEqual([]);
  });
  it("does not silently replace conflicting human decisions or revive retired values",async()=>{
    let book:Notebook=emptyBook("A");
    const desk=new ResearchDesk(()=>({preferences:defaultPreferences,projects:[{id:"A",name:"A",paperFolderIDs:[],createdAt:1,updatedAt:2}],papers:[],conversations:[thread]}),
      {read:async()=>book,write:async b=>{book=structuredClone(b);}});
    const old=memory("仪器与限制","最高温度为 40 °C");
    const proposed=memory("仪器与限制","最高温度改为 52 °C");
    await desk.remember("A",old);
    await desk.remember("A",proposed);
    expect(recall(book,"温度")).toContain("40");
    expect(recall(book,"温度")).not.toContain("52");
    expect(book.memories[0].replaces).toBe(old.id);
    await desk.resolveConflict("A",proposed.id);
    expect(recall(book,"温度")).not.toContain("40");
    expect(recall(book,"温度")).toContain("52");
    await desk.forget("A",proposed.id);
    expect(recall(book,"温度")).toBe("");
    const updates=mergeMemories([old],[{...proposed,automatic:true}]);
    expect(updates.find(m=>m.id===proposed.id)?.confirmed).toBe(false);
  });
});
