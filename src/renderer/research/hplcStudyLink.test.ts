import {describe,it,expect,vi} from "vitest";
import type {HplcBatch,HplcResult} from "../../shared/hplc/types";
import type {HplcAPI} from "../../shared/hplc/ipc";
import {defaultHplcConfig} from "../../shared/hplc/types";
import {assessBatch,exactLinks,readLinks,requireReview} from "./hplcStudyLink";
import {acceptRevisions,inspectLinks,reviewedDesign} from "./linkRevision";
import {belongsToProject,legacyBatchOwners,projectBatches} from "./projectBatches";
import {readingFromHplc,type ActiveDesign} from "./studyRounds";
import type {ResearchConversation} from "./types";

const runs=Array.from({length:6},(_,i)=>({id:"R1-0"+(i+1),settings:[String(10*(i+1))]}));
const matrix={columns:["温度 (°C)"],rows:runs};
const design:ActiveDesign={id:"plan",matrix,plan:{goal:"测试",kind:"study",matrix,brief:{
  text:"目标产物 X",target:"X",count:6,confirmedAt:1,source:"input",metric:"yieldPct"
},steps:[],sources:[],pending:[],notices:[]}};
function sample(sample:string,id:string,value?:number,product="X"):HplcResult{
  return {id,sample,path:id+".csv",group:"",excluded:false,fileID:"file-"+id,totalPeakArea:100,
    measurements:[{compound:product,role:"product",analyteID:"a",state:"matched",yieldPct:value}]};
}
const make=(...results:HplcResult[]):HplcBatch=>({
  id:"A1",projectID:"A",name:"合成批次",revision:1,schema:1,createdAt:"",config:defaultHplcConfig(),audit:[],
  importWarnings:[],references:[],reports:[],curves:[],analysis:{warnings:[],results},
  files:results.map((r,i)=>({id:r.fileID,path:r.path,format:"peak-table",state:"parsed",sha256:(i+1).toString().padStart(64,"0")})),
});
describe("HPLC preview and validated commit",()=>{
  it("rejects unquantified peaks, incorrect targets, exclusion, QC, empty identities and out of range values without losing zero",()=>{
    const b=make(sample("R1-01","zero",0),sample("R1-02","raw"),sample("R1-03","wrong",60,"B"),
      {...sample("R1-04","excluded",35),excluded:true},sample("R1-05","qc",33),sample("R1-06","large",105),sample("","no",35));
    b.analysis.warnings=[{code:"ambiguous-peak",severity:"warning",file:"qc.csv",reason:"命中多峰",action:"复核"}];
    const checks=assessBatch(b,runs,"X",["yieldPct"]);
    expect(checks.map(c=>c.reasons.join())).toEqual(["",expect.stringContaining("未定量"),expect.stringContaining("缺少目标"),
      expect.stringContaining("排除"),expect.stringContaining("命中多峰"),expect.stringContaining("范围"),expect.stringContaining("编号")]);
    expect(checks[5].reported?.yieldPct).toBe(105);
    expect(checks[5].metrics).toBeUndefined();
    const links=exactLinks(b,runs,"X",["yieldPct"]);
    expect(links.pairs).toEqual([{run:"R1-01",row:"zero"}]);
    expect(readLinks(b,runs,["yieldPct"],links).entries).toEqual([{id:"R1-01",metrics:{yieldPct:0}}]);
    for(const row of b.analysis.results.slice(1)){
      expect(()=>readLinks(b,runs,["yieldPct"],{...links,pairs:[{run:"R1-01",row:row.id}]})).toThrow(/核对/);
    }
    expect(readingFromHplc(b,design,"",links)?.study.omitted).toHaveLength(6);
  });
  it("does not assign duplicates or unrelated numbers and requires confirmation for manual mapping and aliases",()=>{
    const b=make(sample("R1-01","a",41),sample("R1_1","b",39),sample("manual","c",50));
    const checks=assessBatch(b,runs,"X",["yieldPct"]);
    expect(checks.every(c=>c.state==="review")).toBe(true);
    expect(checks[0].reasons.join()).toMatch(/重复/);
    const link={...exactLinks(b,runs,"X",["yieldPct"]),pairs:[{run:"R1-04",row:"c"}]};
    expect(()=>requireReview(b,runs,["yieldPct"],link)).toThrow(/手动/);
    expect(()=>requireReview(b,runs,["yieldPct"],{...link,manualConfirmed:true},"different")).toThrow(/产物/);
    expect(()=>requireReview(b,runs,["yieldPct"],{...link,manualConfirmed:true,aliasConfirmed:true},"different")).not.toThrow();
    expect(readLinks(b,runs,["yieldPct"],link).evidence[0].manual).toBe(true);
  });
  it("preserves existing QC gates for global warnings, conversion and revised identities",()=>{
    const b=make({...sample("R1-01","row",25),conversionPct:0});
    expect(exactLinks(b,runs,"",["conversionPct"]).pairs).toHaveLength(1);
    expect(exactLinks(b,runs,"X",["yieldPct","selectivityPct"]).pairs).toHaveLength(0);
    b.importWarnings=[{severity:"error",code:"bad",reason:"导入失败",action:"检查",file:"other.csv"}];
    expect(exactLinks(b,runs,"X",["yieldPct"]).pairs).toHaveLength(0);
    b.importWarnings=[];
    b.reports=[{id:"row",path:"row.csv",fileID:"file-row",format:"peak-table",peaks:[],mismatched:true}];
    expect(exactLinks(b,runs,"X",["yieldPct"]).pairs).toHaveLength(0);
    b.config.reviews.row={identityConfirmed:true};
    expect(exactLinks(b,runs,"X",["yieldPct"]).pairs).toHaveLength(1);
  });
  it("rejects a re-imported file despite a new batch, row ID and filename",()=>{
    const b=make(sample("R1-01","row",26));
    const accepted=readLinks(b,runs,["yieldPct"],exactLinks(b,runs,"X",["yieldPct"]));
    const again={...make(sample("R1-02","renamed",26)),id:"B2"};
    expect(exactLinks(again,runs,"X",["yieldPct"],accepted.evidence).pairs).toHaveLength(0);
    expect(()=>readLinks(again,runs,["yieldPct"],exactLinks(again,runs,"X",["yieldPct"]),accepted.evidence)).toThrow(/重复/);
  });
  it("indexes a thousand reports and keeps only exact matches in the selected matrix",()=>{
    const results=Array.from({length:1000},(_,i)=>sample(i<6?runs[i].id:"external-"+i,"row-"+i,i%99));
    const b=make(...results);
    b.reports=results.map(r=>({id:r.id,fileID:r.fileID,path:r.path,format:"peak-table",peaks:[],mismatched:false}));
    b.analysis.warnings=results.slice(900).map(r=>({file:r.path,severity:"warning",code:"qa",reason:"质控",action:"核对"}));
    const checks=assessBatch(b,runs,"X",["yieldPct"]);
    expect(checks.filter(c=>c.state==="ready")).toHaveLength(6);
    expect(checks.filter(c=>c.state==="review")).toHaveLength(894);
    expect(checks.filter(c=>c.state==="blocked")).toHaveLength(100);
    expect(exactLinks(b,runs,"X",["yieldPct"]).pairs).toHaveLength(6);
  });
  it("distinguishes multiple reports in one source file",()=>{
    const b=make(sample("R1-01","a",24),{...sample("R1-02","b",25),fileID:"file-a"});
    b.reports=b.analysis.results.map(row=>({id:row.id,path:row.path,fileID:row.fileID,format:"peak-table",peaks:[],mismatched:false}));
    const {evidence}=readLinks(b,runs,["yieldPct"],exactLinks(b,runs,"X",["yieldPct"]));
    expect(evidence[0].measurementKey).not.toBe(evidence[1].measurementKey);
  });
  it("re-reads current revisions, blocks stale optimization and creates a new audited snapshot only after approval",async()=>{
    const b=make(sample("R1-01","row",26),sample("R1-02","second",45));
    const mapping=exactLinks(b,runs,"X",["yieldPct"]);
    const rounds=readingFromHplc(b,design,"",mapping)!.study.rounds!;
    const current={...b,revision:2};
    current.analysis.results[0].measurements[0].yieldPct=35;
    expect(()=>requireReview(current,runs,rounds.objectives,mapping)).toThrow(/更新/);
    const get=vi.fn(async()=>current);
    const status=await inspectLinks({get},rounds);
    expect(get).toHaveBeenCalledOnce();
    expect(()=>reviewedDesign({...design,rounds},status)).toThrow(/修订/);
    expect(()=>acceptRevisions({...design,rounds},status,[{batchID:b.id,revision:1}])).toThrow(/变化/);
    const next=acceptRevisions({...design,rounds},status,[{batchID:b.id,revision:2}]);
    expect(next.study.rounds?.observed[0].metrics.yieldPct).toBe(35);
    expect(next.study.rounds?.linked?.[0].revision).toBe(2);
    expect(rounds.observed[0].metrics.yieldPct).toBe(26);
    expect(rounds.linked?.[0].revision).toBe(1);
    expect((await inspectLinks({get},next.study.rounds)).issues).toEqual([]);
    const gone=await inspectLinks({get:async()=>{throw Error("absent");}},rounds);
    expect(gone.issues[0].replacement).toBeUndefined();
    expect(()=>acceptRevisions({...design,rounds},gone,[])).toThrow();
  });
  it("requires a verifiable original when restoring legacy links",async()=>{
    const b=make(sample("R1-01","row",33));
    const rounds=readingFromHplc(b,design,"",exactLinks(b,runs,"X",["yieldPct"]))!.study.rounds!;
    delete rounds.linked![0].measurementKey;
    const restored=await inspectLinks({get:async()=>b},rounds);
    expect(restored.issues).toEqual([]);
    expect(restored.links[0].measurementKey).toBeTruthy();
    expect(rounds.linked![0].measurementKey).toBeUndefined();
    const missing=await inspectLinks({get:async()=>({...b,files:[]})},rounds);
    expect(missing.issues[0].reason).toContain("指纹");
    expect(()=>reviewedDesign({...design,rounds},missing)).toThrow(/重复/);
  });
  it("keeps manual corrections and missing samples out of automatic revision replacement",async()=>{
    const b=make(sample("R1-01","row",33));
    const rounds=readingFromHplc(b,design,"",exactLinks(b,runs,"X",["yieldPct"]))!.study.rounds!;
    rounds.observed[0].metrics={yieldPct:44};
    const status=await inspectLinks({get:async()=>({...b,revision:2})},rounds);
    expect(status.issues[0].replacement).toBeUndefined();
    expect(rounds.observed[0].metrics.yieldPct).toBe(44);
  });
});
describe("project-specific HPLC access",()=>{
  it("includes only the selected project across list, read, import, export and revisions",async()=>{
    const original=make(sample("R1-01","a",33));
    const other={...make(sample("R1-01","b",88)),id:"B1",projectID:"B"};
    const raw={list:async()=>[original,other],get:async(id:string)=>id==="A1"?original:other,
      drop:vi.fn(async()=>original),save:vi.fn(),export:vi.fn()} as unknown as HplcAPI;
    const client=projectBatches(raw,"A",()=>[])!;
    expect((await client.list()).map(b=>b.id)).toEqual(["A1"]);
    await expect(client.get("B1")).rejects.toThrow(/本项目/);
    await expect(client.save("B1",0,original.config)).rejects.toThrow(/本项目/);
    await expect(client.export(["A1","B1"],"xlsx")).rejects.toThrow();
    expect(raw.export).not.toHaveBeenCalled();expect(raw.save).not.toHaveBeenCalled();
    await client.drop([]);expect(raw.drop).toHaveBeenCalledWith([],"A");
  });
  it("never assigns a legacy batch based on a coincident name or moved history",()=>{
    const t={id:"t",projectID:"B",messages:[{sourceProjectID:"A",study:{batchID:"old"}}]} as ResearchConversation;
    const owners=legacyBatchOwners([t]);
    expect(belongsToProject({id:"old"},"B",owners)).toBe(false);
    expect(belongsToProject({id:"old"},"A",owners)).toBe(true);
    expect(belongsToProject({id:"unknown"},"default-workspace",owners)).toBe(true);
  });
});
