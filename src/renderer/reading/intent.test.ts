import {describe,expect,it} from "vitest";
import {actualRequest,bindReading,chosenPapers,readingIntent,rememberPapers} from "./intent";
import type {Paper} from "../../shared/models";
import type {ConversationContext} from "../research/types";
const context:ConversationContext={kind:"paper",sourceID:"paper-a",title:"Selected"};
const papers=[{id:"paper-a"},{id:"paper-b"}] as Paper[];

describe("local paper tools from chat",()=>{
  it.each(["打开文献工作台","打开本地文献库","文献整理","帮我整理文献","查看重复的论文","查看待读文献"])("recognises %s",q=>{
    expect(readingIntent(q)).toMatchObject({view:"library",immediate:true});
  });
  it.each(["帮我找几篇反应设计的综述","帮我检索HMF相关论文","检索文献后给出完整实验方案","列出所有文献文件夹",
    "打开知识网络","比较两篇论文的引用网络","帮我规划一个实验工作流","帮我找 HPLC 研究论文并下载","如何打开文献库？",
    "不要比较所选论文","比较两轮实验变化","我想研究偶联反应","按照这些文献帮我设计实验",
    "检查本项目中实验的进展","查看本项目的全部资料"])("does not capture a different task: %s",q=>{
    expect(readingIntent(q)).toBeUndefined();
  });
  it("separates reading, conditional export and provider-free search",()=>{
    expect(readingIntent("请对比我选中的论文使用的催化剂和产率")).toMatchObject({view:"compare",scope:"selected"});
    expect(readingIntent("提取本项目论文中的计算参数，整理成 Excel")).toMatchObject({view:"compare",scope:"project"});
    expect(readingIntent("请帮我比较这些已选论文的方法和局限")).toMatchObject({view:"read",scope:"selected"});
    expect(readingIntent("不联网，查找本地文献中的溶剂")).toMatchObject({view:"read",offline:true});
    expect(readingIntent("翻译当前 PDF 第 3 页",context)).toMatchObject({bilingual:{page:3,language:"zh"},scope:"paper"});
  });
  it("routes explicit project binding to a manual review, and never interprets paper removal as a link",()=>{
    expect(readingIntent("把选中的论文关联到当前项目")).toMatchObject({associate:"add",scope:"selected"});
    expect(readingIntent("将已选文献移出本项目")).toMatchObject({associate:"remove"});
    expect(readingIntent("从本项目删除已选文献")).toBeUndefined();
  });
  it("does not preselect unrelated titles in project keyword search",()=>{
    const search=readingIntent("在项目文献库中检索 电荷转移")!;
    const launch=bindReading(search,"p",papers,papers);
    expect(actualRequest(launch,papers,papers,false)).toMatchObject({shelf:"project",query:"电荷转移",ids:[]});
  });
  it("does not silently import another project or newly added papers",()=>{
    rememberPapers("proj-a",["paper-b","paper-a","missing"]);
    expect(chosenPapers("proj-b")).toEqual([]);
    const a=bindReading(readingIntent("提取已选论文中的反应条件")!,"proj-a",papers,[papers[0]]);
    expect(a.ids).toEqual(["paper-b","paper-a"]);
    const b=bindReading(readingIntent("对比本项目论文中的实验条件")!,"proj-b",papers,[papers[1]]);
    expect(b.ids).toEqual(["paper-b"]);
    expect(actualRequest(b,papers,papers,true)).toMatchObject({ids:["paper-b"],readOnly:true});
    expect(actualRequest(b,papers,[],false).ids).toEqual([]);
    expect(bindReading(readingIntent("打开双语阅读",context)!,"proj-a",papers,[],context).ids).toEqual(["paper-a"]);
    rememberPapers("proj-a",[]);
  });
});
