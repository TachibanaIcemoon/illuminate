import { describe, expect, it, vi } from "vitest";
import { studyMarkdown, studyRequest, type StudyRecord } from "./studyRoute";
import { runStudy } from "./runStudy";
import { findStudySources, uniqueSources, type StudyAPI } from "./studySearch";
import { paperDownloadRequest, requestedDownloads, wantsInstitution } from "./paperSelection";
import { downloadIssue, classifyDownloadFailure } from "../../shared/literature/downloadIssue";
import type { ResearchMessage } from "./types";

const empty={messages:[]};
const question="你帮我找一下神经网络相关的文献";
const signal=new AbortController().signal;
const search:StudyRecord={
  kind:"search",goal:question,query:"neural networks",notices:[],pending:["不应出现的确认问题"],steps:["多余的流程"],
  sources:[{title:"Neural networks",via:"Crossref",doi:"10.1016/s0893-6080(11)00319-4"}],
  proposal:{baseline:"多余的方案",controls:"a",decision:"b",readout:"c"},
};
const thread={messages:[{role:"assistant",state:"complete",study:search} as ResearchMessage]};

describe("literature retrieval without a plan",()=>{
  it.each([question,"想查一些神经网络文献","我想研究催化反应，先帮我找文献","查找 HMF 氧化的实验条件相关文献",
    "只检索铜催化反应论文，不需要拟定实验方案","我想研究偶联反应，帮我检索文献，不需要设计实验",
    "请给我找关于催化反应实验设计的文献","find papers about experimental plans",
    "我想找几篇 HMF 选择性氧化的综述","我想研究铜催化反应，先查查相关综述",
    "帮我做一个关于催化反应的文献搜索","我想查几篇用 HPLC 测定反应产率的论文",
    "请推荐几篇关于实验条件筛选的综述","我只想查几篇反应设计的文章","只查关于实验设计的论文",
    "查找关于实验设计的论文","find papers about catalytic reaction design"])("retrieves only for %s",topic=>{
    expect(studyRequest(topic,empty)).toMatchObject({kind:"search",retrieve:true});
  });
  it("keeps follow-up refinements on the same route until design is explicitly requested",()=>{
    for (const topic of ["继续","只看最近五年","再找几篇","只要有全文的","优先考虑综述","重新检索"]) {
      expect(studyRequest(topic,thread),topic).toMatchObject({kind:"search",retrieve:true});
    }
    expect(studyRequest("基于这些文献拟定实验方案",thread)).toMatchObject({kind:"study",retrieve:false});
    expect(studyRequest("参考第1篇文献设计实验",thread)).toMatchObject({kind:"study",included:[0]});
    expect(studyRequest("查找神经网络文献并帮我设计实验",empty)?.kind).toBe("study");
    expect(studyRequest("找几篇铜催化反应的综述并帮我设计实验",empty)?.kind).toBe("study");
    expect(studyRequest("给我找关于催化反应实验设计的文献并拟定方案",empty)?.kind).toBe("study");
    expect(studyRequest("我想研究 HMF 氧化，给出实验设计",empty)?.kind).toBe("study");
  });
  it("does not leak experiment prompts into model inputs, replies, or exports from old cards",async()=>{
    const generate=vi.fn().mockResolvedValue(JSON.stringify({
      summary:"请确认检索主题范围。",steps:["虚构步骤"],pending:["不应出现的确认问题"],proposal:search.proposal,
      ranking:[{source:1,relevance:"related",reason:"主题相关"}],
    }));
    const result=await runStudy({request:{kind:"search",goal:question,retrieve:false,localOnly:false,previous:search},
      api:{ai:{generate}} as unknown as StudyAPI,signal,projectId:"test",readOnly:false,papers:[],progress:vi.fn()});
    expect(result.usedAI).toBe(true);
    expect(result.content).not.toContain("请确认");
    expect(result.study).toMatchObject({steps:[],pending:[],kind:"search"});
    expect(result.study.proposal).toBeUndefined();
    expect(result.study.sources[0].reason).toBe("主题相关");
    expect(JSON.stringify(generate.mock.calls[0])).not.toMatch(/previousPlan|previousProposal|临时方案|多余的方案|最需要用户确认的问题/);
    const exported=studyMarkdown(search,"检索结果");
    expect(exported).not.toMatch(/多余的|待确认|不应出现/);
    expect(exported).toContain("Neural networks");
  });
  it("waits for a slow unified search without launching a second billable request",async()=>{
    vi.useFakeTimers();
    try {
      const search=vi.fn(()=>new Promise(resolve=>setTimeout(()=>resolve({
        records:[{id:"p",title:"Neural networks and inference",year:2021,abstract:"A test",sources:["openalex"],
          doi:"10.48550/arxiv.1511.08458"}],sourcesUsed:["openalex"],
      }),15500)));
      const backup=vi.fn(async()=>[{title:"Neural networks",paperId:"10.1016/0893-6080(88)90047-0",year:1988}]);
      const promise=findStudySources({kind:"search",goal:question,query:"neural networks",retrieve:true,localOnly:false},
        {literature:{search},research:{search:backup}} as unknown as StudyAPI,[],false,signal,vi.fn());
      await vi.advanceTimersByTimeAsync(15505);
      const result=await promise;
      expect(search).toHaveBeenCalledTimes(1);
      expect(backup).not.toHaveBeenCalled();
      expect(result.sources).toHaveLength(1);
      expect(result.sources[0]).toMatchObject({recordId:"p",pdfHint:true,isPreprint:true});
      expect(result.notices).not.toContain("PaperSearch 未及时返回，已尝试备用检索。");
    }finally{vi.useRealTimers();}
  });
  it("does not conflate papers sharing only a generic title",()=>{
    const a=search.sources[0];
    expect(uniqueSources([a,{...a,doi:"10.1000/distinct"},{...a,recordId:"r"}])).toHaveLength(2);
  });
});

describe("honest download state",()=>{
  it("offers the Research Square route for an old unsupported link without masking a fresh failure",()=>{
    const task={doi:"10.21203/rs.3.rs-123456/v1",failureClass:"unsupported" as const,useEntitledAccess:true,
      attempts:[{stage:"openalex-oa",status:"error" as const,code:"unsupported_link",message:"有公开全文线索"}]};
    expect(downloadIssue(task).retrySource).toBe("Research Square");
    expect(downloadIssue({...task,doi:"10.1234/unknown"})).toMatchObject({preferOriginal:true,retrySource:undefined});
    const newer=downloadIssue({...task,attempts:[
      {stage:"researchsquare",status:"error",code:"source_mismatch",message:"wrong version"},...task.attempts]});
    expect(newer.retrySource).toBeUndefined();
    expect(newer.title).toContain("无法核对");
  });
  it("separates a checked but unavailable school service from a subscription refusal",()=>{
    const unavailable=downloadIssue({doi:"10.32920/ryerson.14650011",useEntitledAccess:true,failureClass:"no_access",
      attempts:[{stage:"entitled_access",status:"skipped",message:"Entitled access backend unavailable."}]});
    expect(unavailable.institutionUnavailable).toBe(true);
    expect(unavailable.details.join("")).toContain("未能核验学校权限");
    expect(unavailable.next).not.toContain("勾选");
    expect(unavailable.retrySource).toBe("多伦多都会大学资料库");
  });
  it("gives an action for an HTML page and distinguishes it from a server refusal",()=>{
    const old=downloadIssue({doi:"10.18637/jss.v046.i07",useEntitledAccess:true,attempts:[
      {stage:"direct_pdf_url",status:"error",message:"the provider returned an HTML challenge page instead of a PDF"}]});
    expect(old.title).toContain("网页");
    expect(old.retrySource).toContain("JSS");
    const denied=downloadIssue({useEntitledAccess:false,attempts:[
      {stage:"techrxiv",status:"error",code:"site_denied",message:"HTTP 403"}]});
    expect(denied.title).toContain("TechRxiv");
    expect(denied.title).toContain("403");
    expect(denied.preferOriginal).toBe(true);
    expect(denied.retrySource).toBeUndefined();
    expect(denied.next).not.toContain("机构");
  });
  it("classifies all-skipped Crossref/Elsevier attempts from earlier versions",()=>{
    const attempts=[["primary","No primary downloader for crossref"],["direct_pdf_url","No pdf_url found in source metadata."],
      ["unpaywall","No OA PDF URL found or email not configured."],["publisher_api","ELSEVIER_API_KEY not configured."],
      ["entitled_access","Entitled access disabled by useEntitledAccess=false."]].map(([stage,message])=>({stage,message,status:"skipped" as const}));
    const status=downloadIssue({attempts,error:"Download with fallback error.",failureClass:"unknown",useEntitledAccess:false});
    expect(status.kind).toBe("no_access");
    expect(status.details.join("")).toContain("未配置 Elsevier");
    expect(status.next).toContain("机构访问");
    expect(classifyDownloadFailure([...attempts,{stage:"primary",status:"error",message:"network timeout"}])).toBe("external");
    expect(classifyDownloadFailure([{stage:"entitled_access",status:"error",message:"login required"}])).toBe("needs_user");
  });
  it("uses an institution only when chosen without enabling other channels",()=>{
    const explicit="通过机构订阅下载第1篇";
    expect(requestedDownloads(explicit)).toEqual([0]);
    expect(paperDownloadRequest(search.sources,[0],false,wantsInstitution(explicit))).toMatchObject({useEntitledAccess:true,useSciHub:false});
    expect(paperDownloadRequest(search.sources,[0],false).useEntitledAccess).toBe(false);
    expect(requestedDownloads("不要使用学校订阅下载第1篇")).toBeUndefined();
  });
});
