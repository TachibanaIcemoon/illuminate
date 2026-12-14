import { describe, expect, it, vi } from "vitest";
import type { HplcBatch } from "../../shared/hplc/types";
import { hmfVersion, matchesHmfPilot, pilotCsv, pilotRows } from "./hmfPilot";
import { quickPilot, runStudy } from "./runStudy";
import { studyMarkdown, studyRequest, pilotForStudy, type StudyRecord } from "./studyRoute";
import type { StudyAPI } from "./studySearch";
import { reviewBatch } from "./studyDesign";
import type { ResearchMessage } from "./types";

const goal = "我想研究 Cu(I)/ABNO 催化 HMF 的选择性氧化。目标产物是 DFF。";
const empty = { messages: [] };
const old: StudyRecord = { kind: "study", goal, notices: [], sources: [], steps:["首轮规划"], pending:["请告诉我目标产物和允许考察的温度、时间范围。"], saved:true };

describe("provisional HMF feasibility study", () => {
  it("produces a first response for an old conversation without rewriting its notes", () => {
    const previous = { messages: [{ study:old, role:"assistant", state:"complete" } as ResearchMessage] };
    const request = studyRequest("给我一个即时的可行方案",previous)!;
    expect(request.retrieve).toBe(false);
    const study=quickPilot(request)!;
    expect(study.pilot).toBe(hmfVersion);
    expect(study.pending).toEqual([]);
    expect(study.matrix).toBeUndefined();
    expect(pilotForStudy(old)).toBe(true);
    expect(studyMarkdown(old,"测试")).toContain("原记录未变更");
    expect(old.pilot).toBeUndefined();
    expect(old.saved).toBe(true);
    expect(studyMarkdown(study,"测试")).toContain("B-NAB-120");
  });
  it("does not substitute a pilot for incompatible catalysts, constraints, other substrates, or searches", () => {
    for (const input of ["我想研究苯甲醇的氧化", "HMF 使用 CuCl/TEMPO 制 DFF",goal+"目标改为 FDCA",goal+"时间 2-4 小时",goal+"温度 50-80°C",goal+"不要 ABNO，换成水",goal+"密闭加压",goal+"去掉铜盐"])
      expect(matchesHmfPilot(input),input).toBe(false);
    expect(quickPilot({goal,kind:"search",localOnly:false,retrieve:true})).toBeUndefined();
  });
  it("supports the HMF home example and a DFF follow-up lacking numerical bounds", async()=>{
    const call=vi.fn();
    const request=studyRequest("离线研究 Cu(I)/ABNO 催化 HMF 氧化，目标是 DFF",empty)!;
    const result=await runStudy({request,projectId:"p",api:{ai:{generate:call}} as unknown as StudyAPI,
      papers:[],signal:new AbortController().signal,readOnly:false,progress:vi.fn()});
    expect(call).not.toHaveBeenCalled();
    expect(result.study.pilot).toBe(hmfVersion);
    expect(result.study.pending).toHaveLength(0);
    expect(result.content).toContain("A 批 9 瓶");
  });
  it("does not replace an immediate pilot with generic follow-up questions from the model",async()=>{
    const result=await runStudy({request:{goal,kind:"study",retrieve:false,localOnly:false},projectId:"p",
      api:{ai:{generate:async()=>JSON.stringify({summary:"核对先例",findings:[],steps:[],pending:["目标产物是什么？"]})}} as unknown as StudyAPI,
      papers:[],signal:new AbortController().signal,readOnly:false,progress:vi.fn()});
    expect(result.usedAI).toBe(true);
    expect(result.study.pending).toEqual([]);
    expect(result.study.pilot).toBe(hmfVersion);
  });
  it("checks quantities, equal volumes, independent controls and blank observation columns", () => {
    expect(new Set(pilotRows.map(r=>r.id)).size).toBe(18);
    expect(pilotRows[0].volumes.slice(0,5).map((v,i)=>v*[500,50,50,10,100][i]/1000)).toEqual([200,10,10,2,20]);
    for (const row of pilotRows) expect(row.volumes.reduce((s,v)=>s+v,0)).toBe(2000);
    for (const block of ["A","B"]) {
      const rows=pilotRows.filter(r=>r.block===block);
      expect(rows.map(r=>r.min)).toEqual([0,15,45,120,120,120,120,120,120]);
      expect(rows[4].volumes).toEqual([400,0,200,200,200,1000]);
      expect(rows[5].volumes).toEqual([400,200,200,0,200,1000]);
      expect(rows[6].volumes).toEqual([400,0,0,0,0,1600]);
      expect(rows[7].volumes[0]).toBe(0);
      expect(rows[8].volumes[5]).toBe(2000);
    }
    const csv = pilotCsv().trim().split("\r\n").map(row=>row.split(","));
    expect(csv.length).toBe(19);
    expect(csv.slice(1).every(row=>row.length===csv[0].length&&row.slice(13).every(v=>!v))).toBe(true);
  });
  it("does not model missing samples or apply optimization to pilot blanks",()=>{
    const batch = {name:"QA",analysis:{results:[{sample:"A-FULL-015",fileID:"f",measurements:[],id:"f"}],warnings:[]},reports:[],importWarnings:[]} as unknown as HplcBatch;
    const outcome=reviewBatch(batch,{...old,pilot:hmfVersion});
    expect(outcome.summary).toContain("匹配 1 个");
    expect(outcome.pending.join("")).toContain("A-NCU-120");
    expect(outcome.steps.join("")).not.toContain("候选 1");
  });
});
