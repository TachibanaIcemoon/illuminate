import {describe,expect,it,vi} from "vitest";
import {parseConversationSkill} from "../research/conversationSkills";
import {studyRequest} from "../research/studyRoute";
import {readZip} from "../scientific/archive";
import {DeepDesk} from "./desk";
import {conduct,type ResearchIO} from "./engine";
import {wordReport,evidenceWorkbook} from "./export";
import {startRecord,leadsFrom,reportFrom,findingsFrom,uniqueEvidence,reportText,type ProjectResearch,type Evidence} from "./record";

const source={title:"Independent evaluation",url:"https://journal.example.org/test",origin:"Review",kind:"page" as const,
  text:"This test evidence has exactly one verifiable quotation.",doi:"10.9999/test"};
const next={...source,title:"External review",url:"https://journal.example.org/review",doi:"10.9999/review",text:"No firm evidence of benefit was found in a second study."};
const fixture=(topic="Test transition",rounds:1|2|3=2)=>startRecord("project-a",topic,rounds,"mixed");
const lead={question:"What changed?",query:"independent test",channel:"papers" as const};
const counter={question:"Which results conflict?",query:"negative results",channel:"web" as const};
function harness(){
  const checkpoints:ProjectResearch[]=[];
  const calls:string[]=[];
  const model=vi.fn<ResearchIO["model"]>(async(_,payload)=>{
    const args=JSON.parse(payload);
    calls.push(args.task);
    if(args.task==="deep.plan")return JSON.stringify({leads:[lead]});
    if(args.task==="deep.verify")return JSON.stringify({supported:[1]});
    if(args.task==="deep.report")return JSON.stringify({sections:[{title:"Result",text:"A controlled comparison",refs:[1]},
      {title:"Reject this paragraph",text:"Unverified",refs:[999]}],questions:["Under which conditions?"]});
    return JSON.stringify({findings:args.evidence.map((s:Evidence)=>({source:s.id,quote:s.text,claim:"An independent test"})),
      gaps:["External validation"],next:[lead,counter]});
  });
  const lookup=vi.fn<ResearchIO["lookup"]>(async request=>({sources:[request.channel==="web"?next:source],warnings:[]}));
  const local=vi.fn<ResearchIO["local"]>(async()=>[]);
  const io:ResearchIO={model,lookup,local,save:async row=>{checkpoints.push(row);}};
  return {checkpoints,calls,io,lookup,model,local};
}

describe("Independent Deep Research",()=>{
  it("keeps the existing entry points and ordinary paper requests separate",()=>{
    for(const request of ["/deepresearch topic","/deep-research topic","/深度调研 topic","帮我深度调研一下 topic","Deep Research: topic"]){
      expect(parseConversationSkill(request)).toMatchObject({skill:{id:"deepresearch",workspace:"deepresearch"},topic:"topic"});
    }
    expect(parseConversationSkill("/research topic")?.skill.id).toBe("research");
    expect(parseConversationSkill("/literature topic")?.skill.id).toBe("literature");
    expect(studyRequest("帮我查 30 篇锂电池论文",{messages:[]})).toMatchObject({kind:"search",count:30});
    for(const request of ["什么是深度调研","深度研究是什么","不要深度调研，只找论文","我想研究这类反应","普通查文献"])
      expect(parseConversationSkill(request)?.skill.id).not.toBe("deepresearch");
  });
  it("constrains model output to safe unique search terms and user choice",()=>{
    const r=fixture();r.scope="web";
    const generated=[lead,lead,...["https://private.example.org/","C:\\Users\\example","password=sample",""].map(query=>({...lead,query})),counter];
    expect(leadsFrom(generated,r)).toEqual([{...lead,channel:"web"},counter]);
    expect(()=>fixture("不要联网，只在本地总结")).toThrow();
    expect(()=>fixture("我保存的密码是 example")).toThrow();
  });
  it("does not use a title or an invented, mismatched excerpt to support a claim",()=>{
    const combined=uniqueEvidence([],[source,{...source,title:"Same DOI"},{...source,doi:"",url:"https://other.example.org"},
      {...next,text:"",kind:"title"}],1);
    expect(combined).toHaveLength(2);
    const saved={source:1,claim:"Test",quote:source.text};
    const check=findingsFrom([saved,{...saved,source:2},{...saved,source:99},{...saved,quote:"Made up evidence"},
      {...saved,claim:"See https://fake.example.org"}],combined);
    expect(check.rejected).toBe(4);
    expect(check.findings).toHaveLength(1);
    const valid={title:"Title",text:"Evidence",refs:[1]};
    expect(reportFrom({sections:[valid,{...valid,refs:[1,2]},{...valid,refs:[]},{...valid,text:"Fake [7]"}]},check.findings).sections).toEqual([valid]);
  });
  it("updates the next research question with evidence gaps and exports only grounded material",async()=>{
    const {io,checkpoints,calls,lookup}=harness();
    await conduct(fixture(),io,new AbortController());
    const r=checkpoints.at(-1)!;
    expect(calls).toEqual(["deep.plan","deep.review","deep.review","deep.report"]);
    expect(lookup.mock.calls[1][0]).toMatchObject({query:counter.query,channel:"web",exclude:expect.arrayContaining([source.doi])});
    expect(r.status).toBe("complete");expect(r.findings).toHaveLength(2);
    expect(r.report?.sections).toHaveLength(1);
    const md=reportText(r);
    expect(md).toContain(source.url);
    expect(md).not.toContain("Unverified");
    r.topic="A & B < C";
    const zip=await readZip(wordReport(r));
    expect(new TextDecoder().decode(zip.get("word/document.xml"))).toContain("A &amp; B &lt; C");
    expect(new TextDecoder().decode(zip.get("word/_rels/document.xml.rels"))).toContain(source.url);
    const x=await import("xlsx");r.sources[0].title="=1+2";
    const book=x.read(await evidenceWorkbook(r),{type:"array",cellFormula:true});
    expect(book.SheetNames).toEqual(["报告","证据","来源","调研过程"]);
    expect(book.Sheets["来源"].B2.v).toBe("=1+2");expect(book.Sheets["来源"].B2.f).toBeUndefined();
    expect(book.Sheets["证据"].D2.v).toBe(source.text);
  });
  it("searches in parallel, keeps successes despite one outage, and stops early on independent coverage",async()=>{
    const {io,model,lookup,checkpoints}=harness();
    model.mockResolvedValueOnce(JSON.stringify({leads:[lead,counter]}));
    let started=0;
    let ready!:()=>void;const gate=new Promise<void>(resolve=>{ready=resolve;});
    lookup.mockImplementation(async request=>{
      if(++started===2)ready();
      await gate;
      if(request.channel==="web")throw Error("network");
      return {sources:[source,next,{...next,title:"Third",url:next.url+"2",doi:"10.9999/third"}],warnings:[]};
    });
    model.mockResolvedValueOnce(JSON.stringify({findings:[source,next,next].map((p,i)=>({source:i+1,claim:"A finding",quote:p.text})),enough:true}));
    await conduct(fixture("Compare findings",3),io,new AbortController());
    expect(checkpoints.at(-1)?.passes).toHaveLength(1);
    expect(checkpoints.at(-1)?.notes.join("")).toContain("复核 1 段");
    expect(checkpoints.at(-1)?.passes[0].leads[1].warning).toBeTruthy();
  });
  it("drops an unsupported paragraph after checking the actual quotes",async()=>{
    const h=harness(),run=fixture("Check individual claims",3);
    await conduct(run,{...h.io,model:async (system,input,signal)=>{
      const body=JSON.parse(input);
      if(body.task==="deep.report")return JSON.stringify({sections:[{title:"One",text:"Good",refs:[1]},{title:"Two",text:"Overclaim",refs:[1]}]});
      if(body.task==="deep.verify"){
        expect(body.paragraphs[1].quotes[0].quote).toBe(source.text);
        expect(body.paragraphs[1].quotes[0]).not.toHaveProperty("claim");
        return JSON.stringify({supported:[1]});
      }
      return h.model(system,input,signal);
    }},new AbortController());
    const final=h.checkpoints.at(-1)!;
    expect(final.report?.sections.map(p=>p.title)).toEqual(["One"]);
    expect(final.draftReport).toBeUndefined();
  });
  it("only introduces project excerpts after the last public lookup",async()=>{
    const {io,local,lookup,checkpoints,calls}=harness();
    const run=fixture();run.paperIDs=["chosen"];
    local.mockResolvedValue([{title:"Private specimen",origin:"Project",kind:"local",text:"Only for the last stage of evidence review",paperID:"chosen",page:13}]);
    await conduct(run,io,new AbortController());
    expect(calls.slice(-2)).toEqual(["deep.local","deep.report"]);
    expect(JSON.stringify(lookup.mock.calls)).not.toContain("Private specimen");
    expect(local.mock.invocationCallOrder[0]).toBeGreaterThan(lookup.mock.invocationCallOrder.at(-1)!);
    expect(checkpoints.at(-1)?.sources.at(-1)).toMatchObject({paperID:"chosen",page:13});
  });
  it("retries synthesis without repeating discovery or losing the existing receipts",async()=>{
    const h=harness();
    const last=fixture("Retry test",1);
    await conduct(last,{...h.io,model:async(sys,input,signal)=>input.includes('"deep.report"')?"{}":h.model(sys,input,signal)},new AbortController()).catch(err=>expect(err.message).toMatch(/报告/));
    const checkpoint=h.checkpoints.at(-1)!;
    expect(checkpoint.phase).toBe("synthesize");
    await conduct(checkpoint,h.io,new AbortController());
    expect(h.lookup).toHaveBeenCalledTimes(1);expect(h.checkpoints.at(-1)?.status).toBe("complete");
  });
  it("cancels without a late commit",async()=>{
    const h=harness(),abort=new AbortController();
    h.lookup.mockImplementation(async()=>{abort.abort();return {sources:[source],warnings:[]};});
    await expect(conduct(fixture(),h.io,abort)).rejects.toThrow();
    expect(h.checkpoints.at(-1)?.sources).toHaveLength(0);
  });
  it("marks interrupted records paused, scopes to project, and honors disabled permissions",async()=>{
    const item=fixture();
    const write=vi.fn(),remove=vi.fn();
    const desk=new DeepDesk(()=>({papers:()=>[],allowed:()=>true,controls:async id=>({chatDisabled:id==="b"?["deepresearch"]:[]})}),
      {write,remove,list:async key=>key===item.projectID?[item]:[]});
    await desk.load(item.projectID);await desk.load("b");
    expect(desk.read(item.projectID).history[0].status).toBe("paused");
    expect(desk.read("b").history).toHaveLength(0);
    await expect(desk.open("b","Example")).rejects.toThrow(/停用/);
    await desk.remove("b",item.id);
    expect(remove).not.toHaveBeenCalled();expect(write).not.toHaveBeenCalled();
  });
});
