// Drives the real composer, graph, permission checks, storage and scientific tools.
// Classifier supplies NO skill ID. A model fixture fills parameters only after
// the actual selected skill and tool catalog in the application agree.
import assert from "node:assert/strict";
import {auditFixtures} from "./chat-tools-audit.mjs";

export async function auditNaturalSkills(env) {
  const {run,mock,has,send,done,fresh}=env;
  const {doi}=await auditFixtures(env);
  const passed=new Set(),roles=[];
  const chain="请先列出项目资料，再查看 HPLC 批次";
  const receipts=[];
  let prompt,receipt,expected,tool,params,proposed=false;
  mock("ai:generate",async(_,system,messages)=>{
    if (system.includes("意图路由")) return JSON.stringify({kind:"task"});
    if (system.includes("/research 智能体")) {
      const role=system.match(/当前角色：[^()]+\((\w+)\)/)?.[1];
      roles.push(role);
      return JSON.stringify({summary:"角色完成 "+role,basis:"来自测试数据",limitations:[],candidateKeys:[],evidenceIds:[]});
    }
    if(!system.includes("用户当前请求："))return "{}";
    if(prompt===chain){
      const last=messages.at(-1).content;
      const name=/^工具 (\w+) 返回实际结果/.exec(last)?.[1];
      if(name)receipts.push(name);
      const next=["list_project_assets","list_hplc_batches"][receipts.length];
      return next?JSON.stringify({action:"tool",tool:next,arguments:{}}):"两项查询完成";
    }
    const scope=system.match(/当前技能：\/(\w+) /)?.[1];
    if (scope!==expected || !system.includes("用户当前请求："+prompt)) {
      return "unexpected scope "+scope;
    }
    const last=messages.at(-1).content;
    if(last.startsWith("工具 "+tool+" 返回实际结果")){
      receipt=last.slice(last.indexOf("\n")+1);
      return "已核对本次结果";
    }
    if(!proposed && system.includes(tool+" {") && !last.startsWith("工具 ")){
      proposed=true;
      return JSON.stringify({action:"tool",tool,arguments:params});
    }
    return "未取得预期回执 "+last.slice(0,150);
  });

  const ask=async(question)=>{
    assert(!question.startsWith("/"));
    prompt=question;receipt=undefined;proposed=false;
    await fresh();await send(question);await done(1);
    const text=await run(()=>document.querySelector(".conversation-message:last-child").innerText);
    assert(!await run(()=>!!document.querySelector(".research-message-error")),question+" "+text.slice(-180));
    return text;
  };
  const test=async(label,question,name,args,pattern,scope=label)=>{
    expected=scope;tool=name;params=args;
    const text=await ask(question);
    assert(receipt,question+" → "+text.slice(-180));
    if(args===undefined)assert.equal(proposed,false,"read request must use user input directly");
    if(pattern)assert.match(receipt,pattern);
    passed.add(label);
    console.log("PASS",label,name,proposed?"model fixture":"direct");
    try {return JSON.parse(receipt);}catch{return receipt;}
  };
  await test("project","列出所有项目","list_projects");
  await test("project","绑定当前项目的工作文件夹","bind_project_local_folder",{},/bound/);
  for(const path of ["series.csv","Raman.csv","molecule.xyz","density.cube"])
    await test("project","分析 "+path,"analyze_project_file",{path});
  const rows=await test("project","列出当前项目资料","list_project_assets");
  const id=ns=>{
    const entry=(Array.isArray(rows)?rows:rows.entries??rows.firstValues).find(r=>r.namespace===ns);
    assert(entry,"missing imported "+ns);return entry.id;
  };
  await test("data","计算这张数据表的描述统计","analyze_data",{id:id("analysis"),mode:"statistics",x:0,ys:[1]});
  await test("calculator","使用计算器求抛物线与横轴的交点","calculate_math",{action:"solve",expressions:["x^2-5x+6=0"]},/2.*3/);
  await test("spectrum","从拉曼谱图中查找峰位","analyze_spectrum",{id:id("spectroscopy"),spectrumIndex:0});
  await test("structure","计算轨迹的 RMSD 和回转半径","analyze_molecule",{id:id("molecules"),mode:"trajectory"},/points/);
  await test("wavefunction","计算当前网格沿 Z 轴的平面平均","analyze_volume",{id:id("wavefunction"),axis:2},/results/);
  await test("literature","请核验 DOI "+doi,"paper_verify_doi",{dois:[doi]},/qaprobe/i);
  await test("preview","列出所有文献文件夹","list_literature_folders");
  await test("knowledge","查看当前知识网络","read_knowledge");
  await test("model","检查三维建模能力","modeling_tool");
  await test("reaction","列出历史反应项目","list_reaction_projects");
  await test("hplc","列出 HPLC 批次","list_hplc_batches",undefined,undefined,"spectrum");
  await test("terminal","查看终端会话","terminal_list_sessions");
  const goal="规划实验工作流，先做首轮设计";
  await test("experiment",goal,"experiment_plan_workflow",{goal},/steps/);
  await test("design","请用拉丁超立方生成 8 组实验矩阵","design_generate_plan",{objectiveText:"设计矩阵",method:"latin_hypercube",sampleCount:8},/design/);
  await test("separate","为 150 mg 粗产物生成柱层析纯化方案","separate_plan_purification",{title:"测试纯化",crudeMassMg:150},/separation|纯化/);
  await test("optimization","用贝叶斯优化给出下一轮 3 组候选","optimization_recommend_next",{title:"测试优化",batchSize:3},/优化/);
  assert.match(await ask(chain),/两项查询完成/);
  assert.deepEqual(receipts,["list_project_assets","list_hplc_batches"]);
  console.log("PASS two different skills in a single chat turn, both receipts delivered");
  assert.match(await ask("提取 memo.docx 的正文"),/PROBE WORD/);
  passed.add("docx");
  assert.match(await ask("识别扫描件 probe.pdf 第1页文字"),/PROBE|SAMPLE/i);
  passed.add("ocr");
  await ask("帮我画一个苯炔");await has(".reactio-chat-card img");
  passed.add("draw");
  await ask("请用多智能体调研色谱方法");
  assert.deepEqual(roles,["literature","chemistry","design","results","optimization","coordinator"]);
  passed.add("research");
  await fresh();await send("帮我深度调研小样本学习的局限");await has(".deep-composer textarea");
  assert.equal(await run(()=>document.querySelector(".deep-composer textarea").value),"小样本学习的局限");
  passed.add("deepresearch");
  await fresh();await send("请帮我打开设置");await has(".settings-footer");
  passed.add("settings");
  assert.deepEqual([...passed].sort(),["calculator","data","deepresearch","design","docx","draw","experiment","hplc","knowledge",
    "literature","model","ocr","optimization","preview","project","reaction","research","separate",
    "settings","spectrum","structure","terminal","wavefunction"].sort());
  console.log("NATURAL SKILLS",passed.size,"routes verified",Array.from(passed).join(","));
}
