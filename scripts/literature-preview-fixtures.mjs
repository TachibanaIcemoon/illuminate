// Isolated adapter in the Electron test process. Keep real IPC, persistence,
// download queue, library import and PDF renderer. Never spawn a real CLI.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir,writeFile } from "node:fs/promises";
import {join,resolve,sep} from "node:path";
import {PDFDocument} from "pdf-lib";

export async function installFixtures(doi,root){
  const {PaperSearchAdapter}=await import("../dist-electron/electron/paper-search-adapter.js");
  const title="Synthetic chemical synthesis · reader check";
  const time=()=>new Date().toISOString();
  const record={id:randomUUID(),doi,title,year:2026,journal:"Synthetic Lab Notes",authors:["QA"],
    abstract:"A fixture with a related supporting document.",sources:["crossref"],supplements:[],
    downloadStatus:"none",createdAt:time(),updatedAt:time()};
  const makePdf=async(kind,count)=>{
    const pdf=await PDFDocument.create();pdf.setTitle(kind);
    let seed=77;
    const number=()=>{seed=(seed*16807)%2147483647;return String(seed).padStart(10,"0");};
    for(let n=0;n<count;n++){
      const page=pdf.addPage(n===11 ? [980,850] : [630,850]);
      page.drawText(kind+" | "+(n+1),{x:25,y:810,size:14});
      for(let i=0;i<70;i++)page.drawText(Array.from({length:9},number).join("  "),{x:30,y:780-i*10,size:8});
    }
    return pdf.save({useObjectStreams:false});
  };
  const main=await makePdf(title,16),si=await makePdf("Supplementary test observations",3);
  const pathFor=async(folder,file)=>{
    const target=resolve(folder,file);
    assert(target.startsWith(resolve(root)+sep),"Fixture writes must remain under the test directory");
    await mkdir(folder,{recursive:true});
    return target;
  };
  const supplement={id:randomUUID(),label:"Sample SI",filename:"sample-si.pdf",mimeType:"application/pdf",
    size:si.length,status:"available",remoteUrl:"https://papers.test/sample-si.pdf"};
  const school={installed:true,enabled:false,upToDate:true,complete:true,notes:[]};
  const zotero={ok:true,installed:false,running:false,version:"",read:false,write:"no",supplements:true,easyscholar:false,
    metrics:{on:false,fields:{impact:"extra",zone:"extra",citations:"extra"}}};
  const citationList=relation=>({
    target:doi,relation,total:9,provider:relation==="references"?"crossref":"openalex",notes:[],
    papers:Array.from({length:9},(_,i)=>({paperId:relation+"-"+i,title:"Synthetic "+relation+" "+(i+1),
      doi:"10.9999/"+relation+"."+i,year:relation==="references"?2020:2026,authors:["QA"],source:"crossref",
      citationCount:i+1,referenceCount:4}))
  });
  const unexpected=async()=>{throw Error("External CLI calls disabled for synthetic verification");};
  Object.assign(PaperSearchAdapter.prototype,{
    runCli:unexpected,runDirectExecutable:unexpected,runTool:unexpected,openExternalSettings:unexpected,
    inspectEnvironment:async settings=>({
      installed:true,version:"0.9.1",testedVersion:"0.9.1",testedCommit:"fixture",adapterSettings:settings,
      nodeExecutable:"test-runtime",nodeVersion:process.versions.node,school,zotero,platforms:[],configEntries:[],
      toolsCount:0,tools:[],recentLogs:[],checkedAt:time()
    }),
    configureSchool:async(_settings,request)=>{
      assert.equal(request.institution,"复旦大学");
      Object.assign(school,{enabled:true,schoolName:request.institution,schoolNameEn:request.alsoName});
      return {ok:true,message:"测试配置已核对。",school};
    },
    zoteroStatus:async()=>zotero,
    search:async(_settings,request)=>{
      assert.equal(request.query,doi);
      return {query:doi,effectiveQuery:doi,mode:request.mode,sourcesRequested:["crossref"],sourcesUsed:["crossref"],
        sourceCounts:{crossref:1},failedSources:[],errors:{},warnings:[],rawTotal:1,deduplicatedTotal:1,
        records:[structuredClone(record)],searchedAt:time()};
    },
    verifyDois:async(_settings,requested)=>{
      assert(requested.includes(doi));
      return {requested,found:[{...structuredClone(record),verified:{doiVerified:true,verifiedSources:["crossref"]}}],
        notFound:[],lookupFailed:[],verifiedAt:time()};
    },
    citations:async()=>({targetDoi:doi,targetTitle:title,references:citationList("references"),
      citations:citationList("citations"),queriedAt:time()}),
    downloadSinglePaper:async(_settings,request)=>{
      assert.equal(request.doi,doi);
      assert.equal(request.useSciHub,false);
      const pdfPath=await pathFor(request.savePath,"main.pdf");
      await writeFile(pdfPath,main);
      return {ok:true,pdfPath,attempts:[{stage:"oa",status:"ok",message:"Local PDF fixture"}],supplements:[]};
    },
    discoverOaSupplements:async()=>[supplement],
    downloadOaSupplement:async(item,folder)=>{
      assert.equal(item.id,supplement.id);
      const path=await pathFor(folder,item.filename);await writeFile(path,si);
      return {...item,path,status:"saved",size:si.length};
    },
  });
}
