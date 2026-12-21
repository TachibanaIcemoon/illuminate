import { describe, expect, it, vi } from "vitest";
import type { HplcBatch, HplcResult } from "../../shared/hplc/types";
import { studyRequest, studyMarkdown, matrixCsv, isStudyConfirmation, type StudyRecord } from "./studyRoute";
import { reviewBatch, starterSteps, statedFactors, studyMatrix } from "./studyDesign";
import { targetIn } from "./studyOptimization";
import { findStudySources, searchTerms, uniqueSources, type StudyAPI } from "./studySearch";
import { runStudy } from "./runStudy";
import type { ResearchMessage } from "./types";

const empty = { messages: [] };
const example = "我想研究 Cu(I)/ABNO 催化 HMF 的选择性氧化。请检索相关文献，判断可行性，并给出完整的探究流程。";
const follow = "补充条件，目标产物是 DFF，温度 60 至 80 °C，时间 1 至 3 小时。请更新首轮实验方案。";
const local: StudyRecord = { kind: "study", goal: example, steps: [], sources: [], notices: [], pending: [], localOnly: true };
const prior = { messages: [{ id: "m", state: "complete", role: "assistant", study: local } as ResearchMessage] };
const signal = new AbortController().signal;

describe("chat research intent", () => {
  it("distinguishes study, retrieval, general chat, and explicit tools", () => {
    expect(studyRequest(example, empty)?.kind).toBe("study");
    expect(studyRequest("我想研究 Suzuki 偶联", empty)?.kind).toBe("study");
    expect(studyRequest("查找 HMF 选择性氧化为 DFF 的文献", empty)?.kind).toBe("search");
    expect(studyRequest("只查文献，研究苯甲醇氧化", empty)?.kind).toBe("search");
    expect(studyRequest("氧化反应是什么？", empty)).toBeUndefined();
    expect(studyRequest("帮我画苯环", empty)).toBeUndefined();
    expect(studyRequest(example, empty, "draw")).toBeUndefined();
    expect(studyRequest(example, { ...empty, context: { kind: "paper", title: "t", sourceID: "id" } })).toBeUndefined();
    expect(studyRequest("分析下一轮", { ...prior, context: { kind: "hplc", sourceID: "b", title:"b" } })?.kind).toBe("review");
  });
  it("requires an explicit confirmation for saving and keeps the confirmed target", () => {
    expect(isStudyConfirmation("确认并保存草案")).toBe(true);
    expect(isStudyConfirmation("确认")).toBe(false);
    expect(isStudyConfirmation("不要保存方案")).toBe(false);
    expect(targetIn(follow + "请按目标产物的产率和选择性给出下一轮建议")).toBe("DFF");
  });
  it("continues in one conversation without re-querying; honors offline choices", () => {
    const q = studyRequest(follow, prior)!;
    expect(q.retrieve).toBe(false);
    expect(q.goal).toContain(example);
    expect(q.localOnly).toBe(true);
    expect(studyRequest("我想研究另一种偶联反应", prior)?.previous).toBeUndefined();
    expect(studyRequest("只做本地设计，不联网。我想研究 HMF 氧化反应。",empty)?.localOnly).toBe(true);
    expect(targetIn(q.goal)).toBe("DFF");
    expect(searchTerms(example)).toBe("5-hydroxymethylfurfural oxidation copper ABNO");
  });
});

describe("evidence and plan", () => {
  it("no network or model on local prompts and no preset matrix", async () => {
    const call = vi.fn();
    const result = await runStudy({ request: studyRequest("离线研究 HMF 氧化", empty)!,
      projectId: "lab", api: { ai: {generate:call}, research:{search:call}, literature:{search:call} } as unknown as StudyAPI,
      signal, readOnly:false, progress:vi.fn(), papers:[] });
    expect(call).not.toHaveBeenCalled();
    expect(result.study.steps.length).toBeGreaterThanOrEqual(5);
    expect(result.study.matrix).toBeUndefined();
    expect(result.usedAI).toBe(false);
  });
  it("deduplicates SI and DOI variants; keeps only usable links", () => {
    const sources=uniqueSources([
      {title:"Title",via:"a",doi:"10.1000/xxx.s001"},
      {title:"Title",via:"b",doi:"10.1000/XXX"},
      {title:"Title 2",via:"a",doi:"10.1000/xxx"},
      {title:"No link",via:"a",url:"javascript:test"},
    ]);
    expect(sources).toHaveLength(2);
    expect(sources[0].via).toBe("b");
    expect(sources[1].url).toBeUndefined();
  });
  it("uses stateless mode without claiming verified full text", async () => {
    const search=vi.fn(async()=>({records:[{title:"Acetone conversion",sources:["journal"]}]}));
    const api={literature:{search}} as unknown as StudyAPI;
    const result = await findStudySources(studyRequest("find papers about acetone",empty)!, api,[],true,signal,vi.fn());
    expect(search).toHaveBeenCalledWith(expect.objectContaining({readOnly:true,maxResults:12}));
    expect(result.sources.some(s => s.title==="Acetone conversion")).toBe(true);
    expect(result.sources.every(s=>!s.abstract)).toBe(true);
  });
  it("never accepts a model-supplied DOI and falls back when the model is not configured", async () => {
    const api = { ai: {generate:async()=>JSON.stringify({ summary:"10.1000/invalid", findings:[], pending:[], steps:["a","b","c"] })} } as unknown as StudyAPI;
    const res=await runStudy({request:{kind:"study",goal:example,localOnly:false,retrieve:false},
      api, signal, papers:[], projectId:"lab", readOnly:true, progress:vi.fn()});
    expect(res.usedAI).toBe(false);
    expect(res.content).not.toContain("invalid");
    expect(res.study.notices.join("")).toContain("本地规则");
  });
  it("connects a valid model finding to its retrieved record only",async()=>{
    const response={summary:"核对摘要",steps:["一步","二步","三步","四步"],pending:["目标？"],findings:[{source:1,text:"测试线索"}]};
    const api={ai:{generate:vi.fn().mockResolvedValue(JSON.stringify(response))}} as unknown as StudyAPI;
    const request = {kind:"study" as const,goal:example,localOnly:false,retrieve:false,previous:{...local,sources:[{title:"Fixture",abstract:"Mock abstract",via:"test"}]}};
    const res=await runStudy({request,api,signal,papers:[],projectId:"lab",readOnly:true,progress:vi.fn()});
    expect(res.usedAI).toBe(true);
    expect(res.study.sources[0].finding).toBe("测试线索");
    expect(request.previous.sources[0]).not.toHaveProperty("finding");
    expect(studyMarkdown(res.study,res.content)).toContain("测试线索");
  });
  it("aborts before dispatching any calls",async()=>{
    const ctrl=new AbortController();ctrl.abort();
    await expect(runStudy({request:studyRequest(example,empty)!,api:{} as StudyAPI,signal:ctrl.signal,papers:[],projectId:"lab",
      readOnly:false,progress:vi.fn()})).rejects.toMatchObject({name:"AbortError"});
  });
});

async function batchFixture(three = false) {
  const matrix = (await studyMatrix(follow+(three ? " 催化剂用量 1-3 mol%" : ""), "lab"))!;
  const rows=matrix.rows.map((row,i)=>({
    sample: row.id, id: row.id, fileID: "f"+i, excluded:false,
    measurements:[{ compound: "DFF", state:"matched", role:"product", area:34, yieldPct:40+i, selectivityPct:72-i/2 }],
  })) as HplcResult[];
  const batch={ name:"synthetic",analysis:{results:rows,warnings:[]}, reports:rows.map(r=>({fileID:r.fileID})),importWarnings:[] } as unknown as HplcBatch;
  return {matrix,batch,record:{...local,goal:follow,matrix,saved:true}};
}

describe("study design and HPLC evidence",()=>{
  it("takes explicit ranges only and exports a blank measurement sheet",async()=>{
    expect(statedFactors(example)).toHaveLength(0);
    expect(statedFactors("温度 80-60°C，时间 1-1h")).toHaveLength(0);
    expect(statedFactors("初始转化率 10-40%，论文 2020-2025")).toHaveLength(0);
    const {matrix}=await batchFixture();
    expect(matrix.rows).toHaveLength(4);
    expect(matrix.rows.map(r=>r.settings)).toEqual([["60","1"],["60","3"],["80","1"],["80","3"]]);
    expect(matrixCsv(matrix).split("\r\n")).toHaveLength(5);
    expect(starterSteps(follow)[0]).toContain("DFF");
  });
  it("never equates peak area to a yield measurement",async()=>{
    const {batch,record}=await batchFixture();
    batch.analysis.results.forEach(row=>delete row.measurements[0].yieldPct);
    const result=reviewBatch(batch,record);
    expect(result.summary).toContain("0 个样品");
    expect(result.pending.length).toBeGreaterThan(0);
    expect(result.steps.join("")).not.toContain("候选 1");
  });
  it("allows interpolation only with review, QC and a one-to-one match",async()=>{
    const {batch,record}=await batchFixture();
    expect(reviewBatch(batch,{...record,saved:false}).steps.join("")).not.toContain("候选 1");
    const ok=reviewBatch(batch,record);
    expect(ok.summary).toContain("未拟合");
    expect(ok.steps.join("")).toContain("候选 1");
    batch.reports[0].mismatched=true;
    expect(reviewBatch(batch,record).steps.join("")).not.toContain("候选 1");
    batch.reports[0].mismatched=false;
    batch.analysis.results[0].sample="other";
    expect(reviewBatch(batch,record).steps.join("")).not.toContain("候选 1");
  });
  it("can fit a two-objective model on a clean matched eight-run fixture",async()=>{
    const {batch,record,matrix}=await batchFixture(true);
    expect(matrix.rows.length).toBe(8);
    batch.analysis.results[2].measurements[0].selectivityPct=65;
    const result=reviewBatch(batch,record,"按产率和选择性优化");
    expect(result.summary).toContain("已拟合");
    expect(result.steps.join("")).toContain("等权");
    delete batch.analysis.results[0].measurements[0].selectivityPct;
    expect(reviewBatch(batch,record,"按产率和选择性优化").steps.join("")).not.toContain("候选 1");
  });
});
