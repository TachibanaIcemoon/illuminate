import {describe, expect, it, vi} from "vitest";
import {skillRegistry} from "../../core/skills/registry/SkillRegistry";
import {languageRoutes, naturalReadRequest, naturalSkillHint, skillCatalog} from "./naturalSkills";
import {allowToolForQuestion, planConversation} from "./agentIntent";
import {conversationSkills, findConversationSkill, OPEN_SKILL_TOOLS, parseConversationSkill} from "./conversationSkills";
import type {ResearchConversation} from "./types";
import {localKnowledgeRequest} from "./knowledgeTools";
import {studyRequest} from "./studyRoute";

const requests:Record<string,string>={
  experiment:"把这项研究拆成实验工作流",
  design:"用全因子设计生成一张条件矩阵",
  separate:"帮我推荐柱层析洗脱梯度",
  optimization:"推荐下一轮贝叶斯优化候选点",
  research:"请用多智能体调研相关方法",
  deepresearch:"帮我深度调研图神经网络的适用边界",
  project:"列出当前项目资料",
  literature:"帮我核验文献中的 DOI",
  preview:"总结这篇论文的方法",
  docx:"提取实验记录.docx 的正文",
  ocr:"请识别扫描件的文字",
  data:"对数据表做线性回归",
  calculator:"求解方程 x²−5x+6=0 并在图上标出根",
  spectrum:"对拉曼光谱做基线校正",
  structure:"分析轨迹的回转半径和 RMSD",
  draw:"绘制反应式",
  model:"帮我检查当前三维模型",
  wavefunction:"计算电子密度的平面平均",
  reaction:"列出历史反应项目",
  terminal:"列出所有终端会话",
  settings:"打开模型设置",
  hplc:"列出当前项目的 HPLC 批次",
  knowledge:"比较两篇文章的引文网络",
};

describe("natural-language access to the desktop skill registry",()=>{
  it("covers the complete manifest registry, picker and compatible aliases",()=>{
    const registered=skillRegistry.getAll().map(m=>m.id);
    const picker=conversationSkills.map(s=>s.id);
    expect(registered.every(id=>picker.includes(id as typeof picker[number]))).toBe(true);
    expect(Object.keys(requests).sort()).toEqual([...picker,"hplc","knowledge"].sort());
    expect(languageRoutes.map(r=>r.id).sort()).toEqual(Object.keys(requests).sort());
    for(const {id,skill} of languageRoutes){
      expect(skillCatalog).toContain("/"+id+" ");
      expect(skill.tools.every(t=>OPEN_SKILL_TOOLS.includes(t)),id).toBe(true);
    }
  });
  it.each(Object.entries(requests))("routes %s without slash commands", (id,text)=>{
    expect(naturalSkillHint(text)).toEqual(findConversationSkill(id));
  });
  it("supports Chinese navigation, including non-picker pages",()=>{
    for(const {label,skill} of languageRoutes)if(skill.workspace||skill.id==="settings"){
      expect(parseConversationSkill("请帮我打开"+label)?.skill.command,label).toBe(skill.command);
    }
    expect(parseConversationSkill("open HPLC")?.skill.defaultSubpage).toBe("hplc-analysis");
    expect(parseConversationSkill("不用打开设置")).toBeUndefined();
  });
  it("uses the classifier for ambiguous language without inventing tool arguments",async()=>{
    const generate=vi.fn(async()=>JSON.stringify({kind:"task",skill:"/separate"}));
    const result=await planConversation({generate,cancel:vi.fn()} as never,new AbortController().signal,
      "这两个斑点如何拉开？",{messages:[]} as unknown as ResearchConversation);
    expect(result.skill?.id).toBe("separate");
    expect(generate).toHaveBeenCalledOnce();
  });
  it("parses document paths, page ranges and axes exactly, without executing composite commands",()=>{
    expect(naturalReadRequest("请读取「项目 A/表格.docx」的正文")?.call.arguments).toEqual({path:"项目 A/表格.docx"});
    expect(naturalReadRequest("识别扫描件 test.pdf 第2至5页的文字")?.call.arguments).toEqual({path:"test.pdf",from:2,to:5});
    expect(naturalReadRequest("计算当前网格沿 X 轴的平面平均",{kind:"wavefunction",sourceID:"abc",title:"Grid"})?.call.arguments).toEqual({axis:0});
    expect(naturalReadRequest("计算当前网格沿 X 轴的平面平均")).toBeUndefined();
    for(const q of ["不要读取 test.docx","举例说明如何读取文献","列出所有项目并保存","解释一下如何下载论文"])
      expect(naturalReadRequest(q)).toBeUndefined();
    expect(allowToolForQuestion("terminal_run_command","不要执行，只解释终端命令")).toBe(false);
    expect(allowToolForQuestion("paper_download","只想看看摘要，不要下载论文")).toBe(false);
    expect(allowToolForQuestion("write_project_file","仅查看，不修改文件")).toBe(false);
  });
  it("respects named projects and parses two DOIs without treating trailing prose as an identifier",()=>{
    for(const question of ["新建名为 QA design 的光还原反应项目","读取 QA design 反应项目"]) {
      expect(studyRequest(question,{messages:[]})).toBeUndefined();
      expect(naturalSkillHint(question)?.id).toBe("reaction");
    }
    expect(localKnowledgeRequest("比较 10.9999/qa0 与 10.9999/qa1 的引用路径")).toMatchObject({
      tool:"citation_compare",arguments:{from:"10.9999/qa0",to:"10.9999/qa1",view:"paths"},
    });
  });
});
