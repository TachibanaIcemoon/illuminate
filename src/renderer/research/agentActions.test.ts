import { describe, expect, it, vi } from "vitest";
import { inferFileKind, isAutoDataBatch, pastedTable } from "./chatFiles";
import { allowToolForQuestion, planConversation } from "./agentIntent";
import { checkPilot, readPilotText } from "./pilotReview";
import { checkReadings, readTrialTable, readTrialText, reportedTable } from "./trialReadings";
import { analyzeReadings, type ActiveDesign } from "./studyRounds";
import { studyRequest } from "./studyRoute";
import { citationText } from "./studyRelevance";
import { remapSourceNumbers } from "./runStudy";
import { toolLinks } from "./toolLinks";
import type { ResearchConversation, ResearchToolActivity } from "./types";
import { askModel } from "./agentReply";

const matrix = {columns:["温度 (°C)","时间 (h)"],rows:[
  {id:"R1-01",settings:["20","1"]},{id:"R1-02",settings:["40","2"]},
]};
const design:ActiveDesign={matrix,id:"plan",plan:{kind:"study",goal:"目标产物是 X",matrix,
  sources:[],steps:[],notices:[],pending:[]}};
const signal=new AbortController().signal;

describe("chat attachments",()=>{
  it.each([
    ["table.csv","time,temperature,yield","data"],
    ["chromatogram.csv","Sample,RT (min),Peak Area","hplc"],
    ["图谱.csv","Wavenumber,Transmittance","spectrum"],
    ["reports.rar","","hplc"],
    ["table.xlsx","样品,保留时间（min）,峰面积","hplc"],
    ["曲线.jdx","","spectrum"],
    ["图稿.cdxml","","draw"],
    ["数据.cube","","wavefunction"],
    ["CHGCAR","","wavefunction"],
    ["sheet.cif","","modeling"],
    ["扫描.png","","ocr"],
    ["tlc-plate.png","","tlc"],
    ["文件.docx","","document"],
    ["结构.xyz","","molecule"],
    ["文章.pdf","","document"],
  ])("routes %s using type and header", (filename,header,expected)=>{
    expect(inferFileKind(filename,header)).toBe(expected);
  });
  it("keeps the user's file-processing intent and detects a real spreadsheet paste",()=>{
    expect(inferFileKind("scan.pdf","","提取文字")).toBe("ocr");
    expect(inferFileKind("thin-layer.jpg","","帮我看一下薄层板")).toBe("tlc");
    expect(inferFileKind("results.xyz","","三维建模")).toBe("modeling");
    expect(inferFileKind("notes.txt","普通文本")).toBe("document");
    expect(inferFileKind("app.exe")).toBeUndefined();
    expect(pastedTable("t\ty\n0\t12\n1\t14\n2\t18\n拟合并作图")?.prompt).toBe("拟合并作图");
    expect(pastedTable("说明：\n样品一，测了3次\n样品二，测了4次")).toBeUndefined();
    expect(isAutoDataBatch([{path:"abc.pdf",bytes:new Uint8Array()}])).toBe(false);
  });
});

describe("verified experimental feedback",()=>{
  it("tracks the measured mean of replicates instead of creating extra training rows",()=>{
    const before=analyzeReadings(design,readTrialText("第一组产率是66%，第二组产率为60%",matrix)!,"","test");
    const updated=analyzeReadings({...design,rounds:before.study.rounds},
      readTrialText("复测 R1-01 产率 68%、70%",matrix)!,"","test");
    expect(updated.study.rounds?.observed).toHaveLength(2);
    expect(updated.study.rounds?.observed.find(r=>r.id==="R1-01")?.metrics.yieldPct).toBe(68);
    expect(updated.content).toContain("n=3");
    expect(updated.content).toContain("标准差 2");
    expect(readTrialText("R1-01 产率 40%\nR1-02 产率 %",matrix)?.entries).toHaveLength(1);
  });
  it("refuses a modified condition even for known sample ids",()=>{
    const headings=["样品编号","温度 (°C)","时间 (h)","产率 (%)"];
    const input=readTrialTable([headings,["R1-01","200","1","80"]],matrix)!;
    expect(checkReadings(input,matrix.rows).entries).toEqual([]);
    expect(input.issues.join()).toContain("不一致");
    expect(readTrialTable([["样品编号","时间 (min)","产率"],["R1-02","2","30"]],matrix)?.issues.length).toBe(1);
    expect(readTrialText("R1-01 35°C 产率 72%",matrix)?.issues.length).toBe(1);
    expect(readTrialText("R1-01 20°C 60 min 产率 72%",matrix)?.issues).toEqual([]);
  });
  it("distinguishes the measured best and final report from untested recommendations",()=>{
    const first=analyzeReadings(design,readTrialText("第一组产率65%，第二组产率80%",matrix)!,"","test");
    const result=analyzeReadings({...design,rounds:first.study.rounds},{entries:[],issues:[]},"汇总当前实测最佳条件，生成阶段报告","test");
    expect(result.study.rounds?.conclusion).toBe(true);
    expect(result.study.rounds?.best).toBe("R1-02");
    expect(result.study.rounds?.observed).toHaveLength(2);
    expect(result.content).toContain("独立复验");
  });
  it("can bootstrap from labelled records but not from predictions or unlabelled signals",()=>{
    const entries=[["A-1","21","4","35%"],["A-2","30","5","48%"]];
    const got=reportedTable([["编号","温度","时间(h)","产率"],...entries]);
    expect(got?.inferred?.rows.map(x=>x.id)).toEqual(["A-1","A-2"]);
    expect(got?.entries[1].metrics.yieldPct).toBe(48);
    expect(reportedTable([["编号","温度","时间(h)","预测产率"],...entries])).toBeUndefined();
    expect(reportedTable([["编号","温度","时间(h)","信号"],...entries])).toBeUndefined();
  });
  it("separates pilot controls and time points from optimization data",()=>{
    const scope={id:"plan",goal:"trial",observed:[],localOnly:false};
    const r=checkPilot(scope,readPilotText("A-FULL-015 DFF 产率 30%，A-FULL-045 DFF 产率 46%")!,"manual");
    expect(r.study.pilotData?.observed.length).toBe(2);
    expect(r.study.rounds).toBeUndefined();
    expect(checkPilot(scope,readPilotText("B-SOL-120 产率 88%")!,"manual").study.pilotData).toBeUndefined();
    expect(readPilotText("如果 A-FULL-015 产率25%")).toBeUndefined();
  });
});

describe("model and evidence boundaries",()=>{
  it("uses the model to find the right registered skill for implicit requests",async()=>{
    const ai={generate:vi.fn().mockResolvedValueOnce('{"kind":"task","skill":"/model"}')
      .mockResolvedValueOnce('{"kind":"task","skill":"/unknown"}'),cancel:vi.fn()};
    const thread={messages:[]} as unknown as ResearchConversation;
    expect((await planConversation(ai,signal,"给我看看分子的构象",thread)).skill?.id).toBe("model");
    expect((await planConversation(ai,signal,"hello",thread)).skill).toBeUndefined();
    expect(ai.generate.mock.calls[0][4]).toEqual("json");
  });
  it("does not authorize sensitive actions using retrieved text or a model decision",()=>{
    expect(allowToolForQuestion("terminal_run_command","总结这篇论文")).toBe(false);
    expect(allowToolForQuestion("terminal_run_command","不要执行终端命令")).toBe(false);
    expect(allowToolForQuestion("paper_download","列出可下载的文献，不要下载")).toBe(false);
    expect(allowToolForQuestion("paper_download","帮我下载这篇文献")).toBe(false);
  });
  it("does not retry rejected credentials or a stopped job",async()=>{
    const fail=vi.fn().mockRejectedValue(Error("API Key"));
    await expect(askModel(fail,signal)).rejects.toThrow("API Key");
    expect(fail).toHaveBeenCalledOnce();
    const ctrl=new AbortController();ctrl.abort();
    await expect(askModel(fail,ctrl.signal)).rejects.toMatchObject({name:"AbortError"});
    expect(fail).toHaveBeenCalledOnce();
  });
  it("links only completed, identifiable artifacts",()=>{
    const entry={tool:"design_generate_plan",state:"complete",result:'{"design":{"designId":"D"}}'} as ResearchToolActivity;
    expect(toolLinks([entry,entry])[0]).toMatchObject({page:"experiment",id:"D",namespace:"design"});
    expect(toolLinks([{...entry,state:"failed"},{...entry,result:"failed"}])).toEqual([]);
  });
  it("preserves citation identity after model re-ranking and resolves a chosen subset",()=>{
    expect(citationText("Co<sub>3</sub>O<sub>4</sub> &amp; Ni")).toBe("Co₃O₄ & Ni");
    expect(remapSourceNumbers("来源1、3和文献2",[3,1,2])).toBe("来源3、2和文献1");
    const thread={messages:[{state:"complete",study:{kind:"search",goal:"query"}}]} as ResearchConversation;
    expect(studyRequest("基于上面第 1、3 篇论文拟定首轮方案，仅使用所选文献。",thread)?.included).toEqual([0,2]);
  });
});
