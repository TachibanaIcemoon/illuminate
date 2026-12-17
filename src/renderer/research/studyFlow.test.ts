import { describe, expect, it, vi } from "vitest";
import { createReadingDrafts, sampleKey, readTrialTable, readTrialText } from "./trialReadings";
import { analyzeReadings, feedbackIntent, roundSheet, trialDesign, type ActiveDesign } from "./studyRounds";
import { statedFactors, studyMatrix } from "./studyDesign";
import { rankStudySources } from "./studyRelevance";
import { uniqueSources } from "./studySearch";
import { paperDownloadRequest, requestedDownloads } from "./paperSelection";
import { interpretEvidence } from "./agentReply";
import type { StudyRecord } from "./studyRoute";
import type { ResearchMessage } from "./types";

it("keeps unsent readings in the active conversation and matrix only", () => {
  const drafts = createReadingDrafts();
  const render = vi.fn();
  const unsubscribe = drafts.subscribe(render);
  drafts.edit("chat", "m1", "R1-01yieldPct", "0");
  drafts.edit("chat", "m1", "R1-02yieldPct", "42.1");
  const previous = drafts.get("chat", "m1");
  expect(previous).toEqual({"R1-01yieldPct":"0","R1-02yieldPct":"42.1"});
  expect(drafts.get("other", "m1")).toBeUndefined();
  expect(drafts.get("chat", "m2")).toBeUndefined();
  expect(createReadingDrafts().get("chat", "m1")).toBeUndefined();
  drafts.edit("chat", "m1", "R1-02yieldPct", "");
  expect(drafts.get("chat", "m1")).toEqual({"R1-01yieldPct":"0"});
  expect(previous?.["R1-02yieldPct"]).toBe("42.1");
  unsubscribe();
  drafts.clear("chat");
  expect(drafts.get("chat", "m1")).toBeUndefined();
  expect(render).toHaveBeenCalledTimes(3);
});

const goal = "研究一种催化反应，目标产物是 X，温度 20 至 40 °C，时间 1 到 3 小时";
const plan: StudyRecord = {kind:"study",goal,steps:[],notices:[],sources:[],pending:[]};
const msg = (study: StudyRecord, id="m")=>({id,study,state:"complete",role:"assistant"} as ResearchMessage);
const setup = async (): Promise<ActiveDesign> => {
  const matrix=(await studyMatrix(goal,"p"))!;
  return {plan:{...plan,matrix},matrix,id:"m"};
};
const text = "实测结果，R1-01 产率 32%，R1-02 产率 51%，R1-03 产率 48%，R1-04 产率 65%。下一轮怎么做？";

describe("experiment turns",()=>{
  it("keeps raw measurements, uses an actual optimizer and never invents future yields", async()=>{
    const design=await setup();
    const first=analyzeReadings(design,readTrialText(text,design.matrix)!,text,"测试");
    const one=first.study.rounds!;
    expect(one.strategy).toBe("explore");
    expect(one.observed.map(r=>r.metrics.yieldPct)).toEqual([32,51,48,65]);
    expect(one.best).toBe("R1-04");
    expect(one.samples.slice(4).map(r=>r.id)).toEqual(["R2-01","R2-02"]);
    expect(roundSheet(one,true)).toHaveLength(3);
    const messages=[msg(design.plan),msg(first.study,"review")];
    const second=feedbackIntent("R2-1 产率 73.25%, R2-02 产率 69%",messages,"new")!;
    const two=analyzeReadings(second.design,second.input,"","测试").study.rounds!;
    expect(two.strategy).toBe("model");
    expect(two.modelSize).toBe(6);
    expect(two.best).toBe("R2-01");
    expect(two.observed).toHaveLength(6);
    expect(two.samples).toHaveLength(8);
    expect(one.samples).toHaveLength(6);
    expect(two.samples.every(r=>+r.settings[0]>=20 && +r.settings[0]<=40 && +r.settings[1]>=1 && +r.settings[1]<=3)).toBe(true);
    expect(new Set(two.samples.map(s=>s.settings.join())).size).toBe(8);
    expect(two.observed.some(o=>o.id.startsWith("R3"))).toBe(false);
  });
  it("recognizes labelled, ordered and pasted observations and continues an incomplete round",async()=>{
    const design=await setup();
    expect(sampleKey("r1-2")).toBe("R1-02");
    const first=analyzeReadings(design,readTrialText("R1-01 收率为 15%，选择性 82%",design.matrix)!,"","test");
    expect(first.study.rounds?.observed[0].metrics).toEqual({yieldPct:15,selectivityPct:82});
    expect(first.study.rounds?.strategy).toBe("waiting");
    const remaining=feedbackIntent("实测产率分别是 45%, 52%, 61%",[msg(design.plan),msg(first.study,"r")],"second")!;
    expect(remaining.input.entries.map(o=>o.id)).toEqual(["R1-02","R1-03","R1-04"]);
    const t = readTrialText("样品编号\t产率 (%)\t选择性 (%)\nR1-01\t24.8\t52\nR1-02\t26\t58", design.matrix)!;
    expect(t.entries[1].metrics).toEqual({yieldPct:26,selectivityPct:58});
    expect(readTrialTable([["样品编号","峰面积"],["R1-01","90"]],design.matrix)).toBeUndefined();
  });
  it("rejects assumed, invalid, conflicting and out-of-plan values without mutating history",async()=>{
    const design=await setup();
    for(const bad of ["假设 R1-01 产率90%","预测 R1-01 产率 70%","R1-01 峰面积 30"]) expect(readTrialText(bad,design.matrix)).toBeUndefined();
    for(const bad of ["R1-01 收率 -2%", "R1-01 产率 101%", "R1-02 25%, R1-02 20%","R2-03 产率 49%","按编号产率分别是 40%，60%"]) {
      const res=analyzeReadings(design,readTrialText(bad,design.matrix)!,bad,"test");
      expect(res.study.rounds,bad).toBeUndefined();
      expect(res.study.pending.length).toBeGreaterThan(0);
    }
    const first=analyzeReadings(design,readTrialText("R1-01 产率 72%",design.matrix)!,"","test");
    const next={...design,rounds:first.study.rounds};
    expect(analyzeReadings(next,readTrialText("R1-01 产率 76%",design.matrix)!,"","test").study.rounds).toBeUndefined();
    expect(analyzeReadings(next,readTrialText("更正 R1-01 产率 76%",design.matrix)!,"","test").study.rounds?.observed[0].metrics.yieldPct).toBe(76);
    expect(first.study.rounds?.observed[0].metrics.yieldPct).toBe(72);
    expect(trialDesign([msg(design.plan),msg(plan,"new")])).toBeUndefined();
  });
  it("reads conditions from a real report without a design and normalizes units",()=>{
    const event=feedbackIntent("实测 30°C 60 min 产率 28%；40°C 2h 产率 52%",[],"test")!;
    expect(event.design.matrix.rows.map(row=>row.settings)).toEqual([["30","1"],["40","2"]]);
    expect(statedFactors("温度 30 到 50 度，时间 30 min 到 2 h").map(f=>[f.min,f.max])).toEqual([[30,50],[30,120]]);
  });
  it("calls the API with the supplied evidence, never executes tool-shaped answers",async()=>{
    const ai={generate:vi.fn().mockResolvedValueOnce("结果提示仍需复验。").mockResolvedValueOnce('{"action":"tool","tool":"open_workspace"}'),cancel:vi.fn()};
    const signal=new AbortController().signal;
    const result=await interpretEvidence(ai,signal,"如何优化",{rows:4},"test");
    expect(result.usedAI).toBe(true);
    expect(ai.generate.mock.calls[0][1][0].content).toContain("rows");
    expect((await interpretEvidence(ai,signal,"",{},"test")).usedAI).toBe(false);
  });
});

describe("source ordering and explicit downloads",()=>{
  const records=[{title:"Unrelated local item",via:"project",localId:"local"},
    {title:"Oxidation of other alcohols",via:"x",verified:true},
    {title:"Benzyl alcohol oxidation",doi:"10.1000/first",via:"a"},
    {title:"Selective oxidation of benzyl alcohol to benzaldehyde",doi:"10.1000/second",via:"b"}];
  it("ranks the actual transformation ahead of generic or local hits",()=>{
    const ranked=rankStudySources("苯甲醇氧化为苯甲醛","benzyl alcohol oxidation",records);
    expect(ranked.map(r=>r.doi)).toEqual(["10.1000/second","10.1000/first"]);
    expect(ranked[0].matched).toContain("benzaldehyde");
    expect(rankStudySources("","10.1000/first",records)).toHaveLength(1);
    const merged=uniqueSources([records[2],{...records[2],abstract:"abstract",verified:true,recordId:"r"}]);
    expect(merged[0]).toMatchObject({abstract:"abstract",verified:true,recordId:"r"});
  });
  it("uses checked records only, not predicted links or a full library",()=>{
    expect(requestedDownloads("只下载第1、3篇")).toEqual([0,2]);
    expect(requestedDownloads("不要下载第1篇")).toBeUndefined();
    expect(requestedDownloads("如何下载第2篇？")).toBeUndefined();
    expect(requestedDownloads("用学校账号下载第1、2篇到当前项目")).toEqual([0,1]);
    expect(requestedDownloads("用我保存的学校账号下载这些论文到项目里面",records)).toEqual(requestedDownloads("下载全部论文",records));
    expect(requestedDownloads("帮我用学校账户一键下载前 3 篇文献",records)).toEqual(requestedDownloads("下载前3篇",records));
    expect(requestedDownloads("不要用学校账号下载这些论文",records)).toBeUndefined();
    expect(requestedDownloads("通过学校下载以上全部论文",[{title:"本地",via:"本地",localId:"p"},...records.slice(2,3)])).toEqual([1]);
    expect(requestedDownloads("不要下载全部论文",records)).toBeUndefined();
    expect(requestedDownloads("可以下载全部论文吗？",records)).toBeUndefined();
    expect(requestedDownloads("论文下载",records)).toBeUndefined();
    expect(()=>paperDownloadRequest(records,[0],false)).toThrow();
    const req=paperDownloadRequest(records,[2,2],true);
    expect(req.items.map(r=>r.doi)).toEqual(["10.1000/first"]);
    expect(req.includeSupplements).toBe(true);
    expect(req.useEntitledAccess).toBe(false);
  });
});
