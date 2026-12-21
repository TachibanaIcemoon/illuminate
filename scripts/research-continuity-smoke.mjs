// Synthetic projects, real renderer, IPC and storage. No external model or library.
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export async function continuity(env){
  const {run,wait,has,input,click,send,done,fresh,byText,snapshot,mock,choose,reload}=env;
  const layout=async(...selectors)=>{
    const issues=await run(list=>{
      const report=[];
      if(document.documentElement.scrollWidth>innerWidth+1)report.push("window");
      for(const selector of list){
        const el=document.querySelector(selector);
        if(!el||!el.checkVisibility()){report.push(selector+" not visible");continue;}
        const bounds=el.getBoundingClientRect();
        if(el.scrollWidth>el.clientWidth+2||bounds.right>innerWidth+2||bounds.left< -2)
          report.push(selector+" "+el.scrollWidth+"/"+el.clientWidth+" at "+Math.round(bounds.left));
      }
      return report;
    },selectors);
    assert.deepEqual(issues,[]);
  };
  const calls=[];
  const quotes=new Map([["Test paper one","The experimental sample was measured at 35 C for 1 h with a yield of 88%."],
    ["Test paper two","The experimental sample was measured at 40 C for 2 h with a yield of 79%."]]);
  mock("literature:search",async()=>({records:[],sourcesUsed:["fixture"]}));
  mock("literature:verify-dois",async()=>({found:[],lookupFailed:[],notFound:[]}));
  mock("research:search",async()=>[]);
  mock("ai:generate",async(_,system,messages)=>{
    calls.push({system,body:messages[0].content});
    if(system.includes("文献证据摘录员")){
      const pages=JSON.parse(messages[0].content).pages;
      const quote=[...quotes.values()].find(q=>pages.some(p=>p.page===2&&p.text.includes(q)));
      assert(quote);
      const first=quote.includes("35 C");
      return JSON.stringify({rows:[{page:2,quote,"温度":first?"35 C":"40 C","时间":first?"1 h":"2 h","产率":first?"88%":"79%"},
        {page:1,quote,"温度":"35 C"}]});
    }
    if(system.includes("实验设计助手"))return JSON.stringify({rows:[[25,1],[25,3],[35,1],[35,3],[45,1],[45,3]]});
    if(system.includes("研究助理"))return JSON.stringify({
      summary:"比较两项变量。",steps:["核对文献","控制变量","复验"],pending:[],findings:[],ranking:[],
      recipe:{reactants:"样品 A 与试剂 B",target:"X",catalyst:"候选 C",fixed:"同批次测量",
        variables:"温度 25–45 °C，时间 1–3 h",count:6,readout:"HPLC 外标定量",rationale:"仅用于合成测试。"},
      proposal:{baseline:"先校准",controls:"检查空白",readout:"比较产率",decision:"独立复验"}
    });
    if(system.includes("查看真实工具结果"))return "先复验并核对仪器状态。";
    if(system.includes("意图路由"))return JSON.stringify({kind:"answer"});
    return "合成问答回执";
  });
  const openProject=async name=>{
    await click('button[aria-label="项目"]');
    await click('.rail-project-name[title="'+name+'"]');
    await has(".project-assets-pane");
    await wait(()=>run(name=>document.querySelector(".project-hero-card h2")?.textContent===name,name),"project "+name);
  };
  const createProject=async name=>{
    await click('button[aria-label="项目"]');
    await click('[aria-label="创建项目"]');
    await input('dialog[aria-labelledby="project-editor-title"] input[required]',name);
    await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
    await has('.rail-add-chat[aria-label="在'+name+'中新建对话"]');
  };
  const newChat=async name=>{
    await click('.rail-add-chat[aria-label="在'+name+'中新建对话"]');
    await has(".conversation-start");
  };
  const start=async(name,goal)=>{
    await newChat(name);await send(goal);await done(1);
    await has('.conversation-message .screening-edit');
    await input('textarea[aria-label="首轮实验条件"]',"反应物：样品 A 与试剂 B\n催化剂：候选 C\n目标产物：X\n温度 25–45 °C，时间 1–3 h，共 6 组。");
  };
  const confirm=async()=>{
    await click(".screening-edit .primary-button:enabled");await done(2);
    assert.equal(await run(()=>document.querySelectorAll(".study-matrix tbody tr").length),6);
  };
  const A="项目 A",B="项目 B";
  await createProject(B);
  await start(B,"我想研究 QxBeta 反应，目标产物是 X");
  await confirm();
  await send("R1-01 产率 96.41%");await done(3);
  await has(".conversation-message:last-child .journey-best");
  await createProject(A);
  await start(A,"我想研究 QxAlpha 反应，目标产物是 X");
  // Two PDF fixtures share the topic but deliberately disagree on conditions.
  const paths=[];
  for(const [title,line] of quotes.entries()){
    const pdf=await PDFDocument.create();pdf.setTitle(title);
    pdf.addPage().drawText("Synthetic controlled documents used only for the research traceability test.",{x:25,y:560,size:12});
    pdf.addPage().drawText(line,{x:25,y:560,size:11});
    const path=join(env.directory,title+".pdf");
    await writeFile(path,await pdf.save());paths.push(path);
  }
  env.dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});
  const count=await run(async()=>{
    const api=window.illuminate.library;
    const files=(await api.importPDFs()).imported;
    const contents=await api.load();
    const folderID=crypto.randomUUID();
    contents.folders.push({id:folderID,name:"QxEvidence"});
    for(const [i,p] of contents.papers.entries()){
      p.folderID=folderID;
      p.doi="10.9999/qa"+i;
    }
    await api.save(contents);return files.length;
  });
  assert.equal(count,2);
  await reload();
  const toggleFolder=async enabled=>{
    await openProject(A);
    await has(".project-folder-check input");
    await run(()=>{document.querySelector(".project-folder-check").closest("details").open=true;});
    await click(".project-folder-check input");
    await wait(()=>run(value=>document.querySelector(".project-folder-check input").checked===value,enabled),"folder linkage");
    await pause(220);
  };
  await toggleFolder(true);
  if(process.env.ILLUMINATE_QA_SOURCE_REVIEW==="1"){
    await newChat(A);await send("/literature Test paper");await done(1);
    await has(".study-card[data-kind=search] .search-reading");
    assert.equal(await run(()=>!!document.querySelector(".study-matrix,.screening-edit")),false);
    assert.match(await run(()=>document.querySelector(".search-reading").innerText),/2 篇/);
    await snapshot("project-search-handoff",1370,910);
    const countBefore=calls.length;
    await byText(".search-reading button","联合阅读");
    await has(".reading-room[open] .rr-joint");
    assert.match(await run(()=>document.querySelector(".rr-work-head").innerText),/已选 2 篇/);
    await click('[aria-label="关闭文献工作台"]');
    assert.equal(calls.length,countBefore);
    console.log("PASS search-only result to two in-project papers with no additional model calls");
  }
  await click(".desk-launch");await byText(".desk-top nav button","资料与文献");
  await click(".desk-body details summary");await byText(".desk-body button","全选");
  await byText(".desk-body button","生成条件对照计划");await byText(".desk-footer button","确认并执行 1 步");
  await has(".desk-table tbody tr:nth-child(2)");await has('.desk-body [data-state=complete]');
  assert.equal(await run(()=>document.querySelectorAll(".desk-table tbody tr").length),2);
  if(process.env.ILLUMINATE_QA_SOURCE_REVIEW==="1"){
    await byText(".desk-row button","核对并导出 Excel");await has(".rr-data-table");
    assert.equal(await run(()=>document.querySelectorAll(".rr-send-conditions").length),0);
    const callsBefore=calls.length;
    await run(()=>[...document.querySelectorAll(".rr-data-table tr")].find(el=>el.innerText.includes("35 C")).querySelector("button").click());
    await input('[aria-label="核对 温度"]',"34 C");
    await input('[aria-label="核对说明"]',"Synthetic user correction");
    await byText(".rr-detail footer button","确认此行");
    await click(".rr-send-conditions");await has(".rr-transfer[open]");
    assert.equal(await run(()=>document.querySelectorAll('.rr-transfer [data-field="温度"]').length),1);
    assert.equal(await run(()=>document.querySelectorAll('.rr-transfer [data-field="产率"]').length),0);
    await click('.rr-transfer [data-field="温度"]');
    assert.equal(await run(()=>document.querySelector('.rr-transfer [aria-label="温度采用值"]').value),"34 C");
    assert.match(await run(()=>document.querySelector(".rr-transfer").innerText),/原值 35 C/);
    await has(".rr-transfer .desk-primary:disabled");
    await snapshot("review-citation",1380,900);
    await layout(".rr-transfer",".rr-transfer .condition-picker",".rr-transfer .condition-options");
    await click('.rr-transfer [aria-label="已核对文献条件"]');
    await click(".rr-transfer .desk-primary:enabled");
    await has(".conversation-message .cited-conditions");
    assert.equal(calls.length,callsBefore);
    assert.equal(await run(()=>document.querySelectorAll(".study-matrix,.reading-room[open]").length),0);
    assert.match(await run(()=>document.querySelector(".cited-conditions").innerText),/原值 35 C/);
    assert.equal(await run(()=>document.querySelectorAll(".citation-value").length),1);
    console.log("PASS explicit checked value handoff, original PDF verified, pending rows and yields excluded, no matrix created");
    await click(".desk-launch");await has(".desk-job");await click(".desk-job");await has(".desk-table td button");
  }
  await click(".condition-toggle");await has(".desk-panel .condition-picker fieldset");
  assert.match(await run(()=>document.querySelector(".condition-picker").innerText),/有差异/);
  assert.equal(await run(()=>document.querySelectorAll('[data-field="产率"]').length),0);
  await run(()=>[...document.querySelectorAll('button[data-field="温度"]')].find(e=>e.textContent.includes("35 C")).click());
  await input('[aria-label="温度采用值"]',"34 C");
  await run(()=>[...document.querySelectorAll('button[data-field="时间"]')].find(e=>e.textContent.includes("2 h")).click());
  await run(()=>document.querySelector('.condition-picker').scrollIntoView({block:"start"}));
  await snapshot("paper-conditions",1410,1010);
  await layout(".desk-panel[open]",".condition-picker",".condition-options");
  await has(".condition-picker .desk-primary:disabled");
  await click('[aria-label="已核对文献条件"]');await click(".condition-picker .desk-primary:enabled");
  await has('.conversation-message .cited-conditions');
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix").length),0);
  assert.match(await run(()=>document.querySelector(".cited-conditions").innerText),/人工调整/);
  await click(".citation-line details summary");
  await wait(()=>run(()=>document.querySelector(".cited-conditions").innerText.includes("10.9999/qa")),"stored DOI");
  await run(()=>document.querySelector(".cited-conditions").scrollIntoView({block:"center"}));
  await snapshot("citation-draft");
  await click(".citation-line details button");
  await wait(()=>run(()=>document.querySelector('input[aria-label="当前页码"]')?.value==="2"),"original passage on PDF page 2");
  await toggleFolder(false);
  await click(".progress-continue");
  await has(".cited-conditions .journey-tip");
  assert.equal(await run(()=>document.querySelectorAll(".cited-conditions .journey-tip").length),2);
  assert.doesNotMatch(await run(()=>document.querySelector(".conversation-header").innerText),/Test paper/);
  await has(".screening-edit .primary-button:disabled");
  await toggleFolder(true);
  await click(".progress-continue");
  await has(".screening-edit .primary-button:enabled");
  assert.equal(await run(()=>document.querySelector('[aria-label="调整文献温度"]').value),"34 C");
  console.log("PASS real two-paper comparison, different values, original quote/DOI, human edit, citation jump, unlink guard and re-link");
  await openProject(A);await has(".project-progress");
  const progress=()=>run(()=>document.querySelector(".project-progress").innerText);
  assert.match(await progress(),/尚无实测/);
  assert.doesNotMatch(await progress(),/QxBeta|96\.41/);
  await click(".progress-continue");await has('[data-study-focus=true] .screening-edit');
  await confirm();
  await send("R1-01 产率 0%");await done(3);
  await has(".conversation-message:last-child .journey-best");
  await input(".conversation-composer textarea","未发送的备注 QxDraft");
  await byText(".conversation-message:last-child .result-entry button","填入实测");
  await input('input[aria-label="R1-02 产率"]',"31");
  await openProject(A);await has(".project-progress");await click(".study-timeline summary");
  assert.match(await progress(),/已回填 1 \/ 6/);
  assert.match(await progress(),/条件确认[\s\S]*生成矩阵[\s\S]*回填/);
  assert.doesNotMatch(await progress(),/QxBeta|96\.41/);
  await snapshot("project-progress");await snapshot("project-dark",1200,800,"dark");await snapshot("project-narrow",1024,720);
  await layout(".project-progress",".study-timeline",".progress-continue");
  await click(".progress-continue");await has('[data-study-focus=true] input[aria-label="R1-02 产率"]');
  assert.equal(await run(()=>document.querySelector('.conversation-composer textarea').value),"未发送的备注 QxDraft");
  assert.equal(await run(()=>document.querySelector('[aria-label="R1-02 产率"]').value),"31");
  await input(".conversation-composer textarea","");
  await openProject(A);await has(".project-progress");await reload();
  await openProject(A);await has(".project-progress");
  assert.match(await progress(),/已回填 1 \/ 6/);
  await click(".progress-continue");await done(3);
  console.log("PASS separate projects with identical sample IDs, zero reading, timeline, linked message, preserved drafts and reload");

  const projectID=await run(()=>document.querySelector('[aria-label="对话绑定项目"]').value);
  const otherID=await run(()=>[...document.querySelector('[aria-label="对话绑定项目"]').options].find(o=>o.textContent==="项目 B").value);
  assert.notEqual(projectID,otherID);
  const importBatch=(owner,rows)=>run(async(owner,rows)=>{
    const api=window.illuminate.hplc;
    const files=rows.map(([id,area,rt=1.2,folder=""])=>({
      path:folder+id+".csv",bytes:new TextEncoder().encode("Sample,RT (min),Peak Area\n"+id+","+rt+","+area)
    }));
    let b=await api.drop(files,owner);
    b=await api.calibration(b.id,b.revision,{compound:"X",source:"Synthetic reference",points:[],
      retentionMin:1.2,slope:1000,intercept:100,correlation:1,rangeMgMl:[0,1]});
    const exclude=b.analysis.results.find(r=>r.sample==="Excluded");
    b=await api.save(b.id,b.revision,{...b.config,reaction:{initialMmol:1,dilutionFactor:1,volumeMl:100},
      reviews:exclude?{[exclude.id]:{excluded:true}}:{},
      analytes:[{...b.config.analytes.find(a=>a.name==="X"),role:"product",retentionMin:1.2,
        molecularWeight:100,productPerSubstrate:1,curveID:b.curves.at(-1).id}]});
    return {id:b.id,owner:b.projectID,revision:b.revision,
      rows:b.analysis.results.map(r=>({sample:r.sample,id:r.id,yield:r.measurements[0]?.yieldPct}))};
  },owner,rows);
  const updateBatch=(id,volumeMl)=>run(async(id,volumeMl)=>{
    const api=window.illuminate.hplc,b=await api.get(id);
    return (await api.save(id,b.revision,{...b.config,reaction:{...b.config.reaction,volumeMl}})).revision;
  },id,volumeMl);
  const foreign=await importBatch(otherID,[["R1-02",1064.1]]);
  const batch=await importBatch(projectID,[["R1-02",410],["R1-03",500],["QA-alias",700],["R1-05",1400],
    ["R1-06",310,5.5],["R1-07",390,1.2,"one/"],["R1-07",340,1.2,"two/"],["Blank",100],["Excluded",250]]);
  assert.equal(batch.owner,projectID);assert.equal(foreign.owner,otherID);
  assert.equal(batch.rows.find(r=>r.sample==="Blank").yield,0);
  const chooseBatch=async batchID=>{
    await byText(".conversation-message:last-child .result-entry button","导入数据");
    await wait(()=>run(id=>[...document.querySelector('[aria-label="已有 HPLC 批次"]').options].some(o=>o.value===id),batchID),"project batch list");
    assert(!await run(id=>[...document.querySelector('[aria-label="已有 HPLC 批次"]').options].some(o=>o.value===id),foreign.id));
    await choose('[aria-label="已有 HPLC 批次"]',batchID);
    await has(".batch-linker .batch-audit");
  };
  const large=await importBatch(projectID,[["R1-02",199],
    ...Array.from({length:84},(_,i)=>["LongQA-"+String(i+1).padStart(3,"0"),220+i])]);
  await chooseBatch(large.id);
  const selectedID=await run(()=>document.querySelector('[aria-label="对应样品 R1-02"]').value);
  assert(selectedID);
  const size=await run(()=>document.querySelector('[aria-label="对应样品 R1-02"]').options.length);
  assert(size<=42,"bounded option count");
  await input('[aria-label="筛选回填来源"]',"LongQA-084");
  assert.equal(await run(()=>document.querySelector('[aria-label="对应样品 R1-02"]').value),selectedID);
  assert.equal(await run(()=>document.querySelector('[aria-label="对应样品 R1-03"]').options.length),2);
  await byText(".batch-linker button","取消预览");
  console.log("PASS bounded large-batch preview, source filtering and preserved selection");
  await chooseBatch(batch.id);
  await click(".batch-audit summary");
  const audit=await run(()=>document.querySelector(".batch-audit").innerText);
  for(const expected of ["重复","100%","未定量","排除","没有同编号"])assert(audit.includes(expected),expected);
  assert.equal(await run(()=>document.querySelector(".batch-qc [data-state=ready] b").textContent),"2");
  await byText(".batch-linker button","取消预览");
  assert.equal(await run(()=>document.querySelector(".result-entry button:nth-child(2)").getAttribute("aria-expanded")),"false");
  assert(!await run(()=>document.querySelector(".batch-linker")));
  await done(3);
  await chooseBatch(batch.id);await has('.batch-linker .primary-button:enabled');
  await updateBatch(batch.id,101);
  await click(".batch-linker .primary-button");await has(".batch-linker [role=alert]");
  await done(3);
  assert.match(await run(()=>document.querySelector(".batch-linker [role=alert]").textContent),/已更新/);
  await run(()=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.qaFeedback=text;}}});
  });
  await click(".batch-linker .feedback-copy");
  await wait(()=>run(()=>!!window.qaFeedback),"clipboard fixture");
  const feedback=await run(async()=>{
    const text=window.qaFeedback;
    delete window.qaFeedback;delete navigator.clipboard;
    return {text,version:await window.illuminate.app.version()};
  });
  assert.equal(feedback.text,"illuminate · "+feedback.version+"\n功能　HPLC\n阶段　核对批次修订\n错误类别　来源已变化");
  console.log("PASS local feedback with four approved fields and no actual clipboard access");
  await byText(".batch-linker button","刷新预览");
  await has('[aria-label="对应样品 R1-04"]');
  await choose('[aria-label="对应样品 R1-04"]',batch.rows.find(r=>r.sample==="QA-alias").id);
  await has(".batch-linker .primary-button:disabled");await click(".batch-manual input");
  await click(".batch-linker .batch-audit summary");
  const top=async()=>run(()=>document.querySelector(".batch-linker").scrollIntoView({block:"start"}));
  await top();await snapshot("hplc-preview",1460,1010);await top();await snapshot("hplc-dark",1220,900,"dark");
  await click(".batch-linker .batch-audit summary");await top();await snapshot("hplc-narrow",1010,780);
  await layout(".batch-linker",".batch-qc",".batch-linker .journey-buttons");
  await byText(".batch-linker button","确认回填 3 组并分析");await done(4);
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .journey-best")?.innerText.includes("60.6%")),"manual HPLC result");
  assert(!await run(()=>document.querySelector(".conversation-message:last-child").innerText.includes("96.41")));
  const duplicate=await importBatch(projectID,[["R1-02",410]]);
  await chooseBatch(duplicate.id);
  assert.match(await run(()=>document.querySelector(".batch-audit").textContent),/不可重复回填/);
  await byText(".batch-linker button","取消预览");
  console.log("PASS real HPLC exclusions, missing values, zero, duplicate samples, cancel, stale preview, manual review and duplicate import");
  await updateBatch(batch.id,100);
  await openProject(A);await has(".project-progress");
  await wait(()=>run(()=>document.querySelector(".progress-hint")?.innerText.includes("历史修订")),"stale summary");
  await click(".progress-continue");await has(".batch-recheck");
  await run(()=>document.querySelector(".batch-recheck").scrollIntoView({block:"center"}));
  await snapshot("hplc-revision");
  await click(".batch-recheck input");await click(".batch-recheck .primary-button:enabled");await done(5);
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .journey-best")?.innerText.includes("60%")),"revised measurement");
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/4/);
  await send("R1-05 产率 52%，R1-06 产率 55%");await done(6);
  await byText(".conversation-message:last-child .journey-opt button","贝叶斯优化");await done(7);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/R2-02/);
  await has(".conversation-message:last-child .result-entry button:enabled");
  await click(".conversation-message:last-child .trial-failure summary");
  await choose('[aria-label="失败实验编号"]',"R2-01");
  await input('[aria-label="失败原因"]',"QA 仪器中断");
  await byText(".conversation-message:last-child .trial-failure button","确认登记");await done(8);
  await has(".conversation-message:last-child .result-entry button:enabled");
  assert.equal(await run(()=>document.querySelector(".conversation-composer textarea").value),"");
  await env.drop([["R2-01.csv","Sample,RT (min),Peak Area\nR2-01,1.2,680"],["R2-02.csv","Sample,RT (min),Peak Area\nR2-02,1.2,740"]]);
  await done(9);
  await has(".conversation-message:last-child .link-preview .batch-qc");
  assert(await run(()=>document.querySelector(".link-preview .primary-button")?.disabled));
  await byText(".link-preview button","取消预览");
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child").innerText.includes("重新预览回填")),"cancelled offer can reopen");
  assert(!await run(()=>document.querySelector(".link-preview")));
  assert(!await run(()=>document.querySelector(".conversation-message:last-child .journey-best")));
  console.log("PASS raw HPLC drop requires approval and cancellation does not backfill peak area");
  await send("R2-01 产率 68%，R2-02 产率 74%");await done(10);
  await has(".conversation-message:last-child .journey-opt");
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/74%/);
  console.log("PASS revalidated historical HPLC values kept as separate snapshots and second round using real GP/EI");

  await has(".conversation-message:last-child .journey-opt .primary-button:enabled");
  const beforeQueries=calls.length;
  await choose('[aria-label="研究助手权限模式"]',"readOnly");
  await send("上次做到哪里了？目前最佳条件是什么？还有哪些样品没回填？");await done(11);
  const reply=()=>run(()=>document.querySelector(".conversation-message:last-child .study-reply")?.innerText??"");
  assert.match(await reply(),/已回填 8 \/ 8/);
  assert.match(await reply(),/实测最佳.*R2-02.*74%/);
  assert.doesNotMatch(await reply(),/QxBeta|96.41/);
  await send("为什么推荐 R2-01？");await done(12);
  assert.match(await reply(),/6 个独立条件/);
  assert.match(await reply(),/EI/);assert.match(await reply(),/68%/);
  assert.doesNotMatch(await reply(),/96.41|QxBeta/);
  await snapshot("explain-recommendation");
  await send("上次失败的组有哪些？");await done(13);
  assert.match(await reply(),/R2-01 · QA 仪器中断（已补测）/);
  await byText(".conversation-message:last-child .study-reply button","失败记录");
  await wait(()=>run(()=>document.querySelector("[data-study-focus=true]")?.innerText.includes("实验失败")),"jump to failure record");
  assert.equal(beforeQueries,calls.length);
  await choose('[aria-label="研究助手权限模式"]',"workspace");
  await openProject(A);
  await click('.workspace-assistant-toggle[aria-expanded=false]');
  await has(".workspace-ai-dock-composer-form textarea");
  await send("这个项目做到哪了，下一步该做什么？",true);
  await wait(()=>run(()=>document.querySelector(".workspace-ai-dock-message:last-child .study-reply")?.innerText.includes("74%")),"right dock reads project");
  assert.equal(calls.length,beforeQueries);
  await snapshot("right-dock-progress",1480,915);
  await layout(".workspace-ai-dock-session-bar",".workspace-ai-dock-message:last-child .study-reply",".project-progress");
  const inspector=env.win.webContents.debugger;
  inspector.attach("1.3");
  try{
    await inspector.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await wait(()=>run(()=>matchMedia("(prefers-reduced-motion: reduce)").matches),"reduced motion on");
    await run(()=>{document.documentElement.dataset.theme="dark";});
    env.win.setContentSize(1070,740);
    await pause(460);
    await snapshot("right-narrow-dark",1070,740,"dark");
    await layout(".workspace-ai-dock-session-bar",".workspace-ai-dock-message:last-child .study-reply",".project-progress");
    assert(await run(()=>{
      const box=document.querySelector(".progress-continue").getBoundingClientRect();
      const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
      const send=document.querySelector(".workspace-ai-dock-toolbar .chat-send").getBoundingClientRect();
      const model=document.querySelector(".workspace-ai-dock-toolbar .research-model-button").getBoundingClientRect();
      return !!hit?.closest(".progress-continue")&&Math.abs((send.top+send.bottom)-(model.top+model.bottom))<6;
    }),"project action remains clickable and the dock send action stays aligned");
    assert.equal(await run(()=>document.querySelector(".project-progress").getAnimations({subtree:true})
      .filter(a=>a.playState==="running"&&a.effect.getTiming().duration>1).length),0);
    console.log("PASS progress, condition picker, HPLC and right dock layout in narrow mode with reduced motion");
  }finally{
    await inspector.sendCommand("Emulation.setEmulatedMedia",{features:[]});
    inspector.detach();
    env.win.setContentSize(1410,900);
    await run(()=>{document.documentElement.dataset.theme="light";});
    await pause(380);
  }
  await byText(".workspace-ai-dock-message:last-child .study-reply button","继续本轮");
  await has(".study-focus-strip");
  await wait(()=>run(()=>document.querySelector("[data-study-focus=true] .journey-best")?.innerText.includes("74%")),"resume original experiment from side dock");
  console.log("PASS read-only progress, failure history, GP explanation and right dock resume without model calls");

  await byText(".conversation-message[data-study-focus=true] .journey-buttons button","结束并汇总");
  await done(14);
  const final=".conversation-message:last-child";
  await has(final+" .round-comparison");
  const comparison=await run(q=>document.querySelector(q+" .round-comparison").innerText,final);
  assert.match(comparison,/6 \/ 6/);assert.match(comparison,/2 \/ 2/);
  assert.match(comparison,/待核对口径/);assert(!comparison.includes("+14 个百分点"));
  await run(()=>document.querySelector(".conversation-message:last-child .round-comparison").scrollIntoView({block:"center"}));
  await snapshot("two-rounds",1430,980);
  const exports=[];
  env.win.webContents.session.on("will-download",(_,file)=>{
    const name=file.getFilename();assert(["阶段报告.md","条件与实测结果.csv"].includes(name));
    file.setSavePath(join(env.directory,name));
    file.once("done",(_,state)=>{assert.equal(state,"completed");exports.push(name);});
  });
  await byText(final+" button","导出阶段报告");
  await has(".report-preview[open] .primary-button:disabled");
  const preview=()=>run(()=>document.querySelector(".report-preview pre").textContent);
  await byText(".report-options button","Markdown 原文");
  await wait(()=>run(()=>document.querySelector(".report-preview pre")?.innerText.includes("各轮实测比较")),"verified report preview");
  const original=await preview();
  for(const term of ["QxAlpha","34 C","35 C","10.9999/qa","第 2 页","第 2 轮","QA 仪器中断","R2-02","74%","未纳入","人工调整","QA-alias"])
    assert(original.includes(term),"missing report field "+term);
  assert.match(original,/高斯过程/);
  assert.match(original,/待核对口径/);
  assert.doesNotMatch(original,/96\.41|QxBeta|未发送的备注|[A-Z]:[\\/]|file:\/\/|sk-[a-z0-9]{20}/i);
  await click(".report-options label:first-child input");
  assert(! (await preview()).includes("The experimental sample"));
  await click(".report-options label:nth-child(2) input");
  assert(! (await preview()).includes("QA-alias"));
  await byText(".report-preview footer button","取消");
  assert.equal(exports.length,0);
  await byText(final+" button","导出阶段报告");
  await has(".report-paper table");await snapshot("review-report",1350,910);
  await layout(".report-preview",".report-preview footer",".report-options");
  await snapshot("review-report-dark",1040,715,"dark");
  await layout(".report-preview",".report-preview footer",".report-options");
  await run(()=>{document.documentElement.dataset.theme="light";});
  await click(".report-preview footer input");await click(".report-preview footer .primary-button:enabled");
  await wait(()=>exports.includes("阶段报告.md"),"confirmed Markdown file");
  const text=await readFile(join(env.directory,"阶段报告.md"),"utf8");
  assert.equal(text,original);
  await byText(final+" .round-results button","导出数据");await wait(()=>exports.length===2,"CSV file");
  const csv=await readFile(join(env.directory,"条件与实测结果.csv"),"utf8");
  assert.match(csv,/R2-02/);assert.doesNotMatch(csv,/QxBeta|96\.41/);
  if(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR){
    for(const file of exports)await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,"合成演示-"+file),await readFile(join(env.directory,file)));
  }
  console.log("PASS two-round source comparison, report preview, cancel, optional redaction, exact exported Markdown, CSV and project isolation");

  await click('.conversation-message:last-child button[aria-label="从这里分支"]:enabled');
  await wait(()=>run(()=>document.querySelector(".conversation-header h2")?.innerText.startsWith("分支")),"copy a completed experiment");
  await openProject(A);await has(".project-progress .progress-continue");
  assert(!await run(()=>document.querySelector('[aria-label="选择研究课题"]')));
  assert.match(await progress(),/已回填 8 \/ 8/);
  console.log("PASS branch copy does not double count trials or produce a second topic");
  await start(A,"我想研究 QxDelta 反应，目标产物是 X");
  await openProject(A);await has('[aria-label="选择研究课题"]');
  assert(!await run(()=>document.querySelector(".progress-continue")));
  await snapshot("choose-project-topic");
  await newChat(A);
  const beforeMulti=calls.length;
  await send("这个项目做到哪了？");await done(1);
  await has(".study-choices button:nth-child(2)");
  assert.equal(await run(()=>document.querySelectorAll(".study-choices button").length),2);
  assert.doesNotMatch(await reply(),/96\.41|74%/);
  await run(()=>[...document.querySelectorAll(".study-choices button")].find(b=>b.innerText.includes("QxAlpha")).click());
  await wait(()=>run(()=>document.querySelector(".study-reply")?.innerText.includes("74%")),"selected topic only");
  await snapshot("choose-chat-topic");
  await run(()=>[...document.querySelectorAll(".study-choices button")].find(b=>b.innerText.includes("QxDelta")).click());
  await wait(()=>run(()=>document.querySelector(".study-reply")?.innerText.includes("待确认")&&!document.querySelector(".study-reply")?.innerText.includes("74%")),"switch to draft");
  assert.equal(beforeMulti,calls.length);
  await byText(".study-reply button","查看来源");
  await has('[data-study-focus=true] .screening-edit');
  await click('button[aria-label="移动到项目"]');
  const editor='dialog[aria-labelledby="conversation-editor-title"]';
  await choose(editor+" select",otherID);await click(editor+" button[type=submit]");
  await has(".previous-project-message");
  await wait(()=>run(()=>!document.querySelector(".screening-edit")),"moved draft not actionable");
  await send("这个项目做到哪了？");await done(2);
  assert.match(await reply(),/96\.41/);assert.doesNotMatch(await reply(),/QxAlpha|74%/);
  await openProject(A);
  await has(".project-progress .progress-continue");
  assert(!await run(()=>document.querySelector('[aria-label="选择研究课题"]')));
  await click(".progress-continue");await has(".study-focus-strip");
  await wait(()=>run(()=>document.querySelector("[data-study-focus=true] .journey-best")?.innerText.includes("74%")),"A only after transfer");
  console.log("PASS multiple study choices, no automatic merge, moved thread history isolated and source projects preserved");
}

/** Two different Electron processes share only the disposable test profile. */
export async function recovery({mock,run,click,wait,byText,input,has,snapshot}){
  const reopening=process.argv.includes("--resume-task");
  const calls=[];
  mock("ai:generate",async(_,system,messages,max,progress,format,scope)=>{
    assert(scope?.startsWith("desk-"));
    if(system.includes("本阶段：分析证据。")){
      calls.push("analyze");
      return "已核对 QA42";
    }
    if(system.includes("本阶段：复核结论。")){
      calls.push("review");
      if(!reopening)return new Promise(()=>{});
      assert(JSON.parse(messages[0].content).previous.some(s=>s.result==="已核对 QA42"));
      return "证据检查完成";
    }
    if(system.includes("本阶段：整理报告。")){
      calls.push("report");
      return "QA42 阶段完成";
    }
    throw Error("Unplanned call");
  });
  await click(".desk-launch");
  if(!reopening){
    await input("#desk-goal","整理 QA42 研究数据并出具报告");
    await byText(".desk-new button","创建计划");
    await byText(".desk-footer button","确认并执行 4 步");
    await wait(()=>calls.includes("review"),"in-flight request");
    await has('.desk-step[data-current="true"]');
    assert.deepEqual(calls,["analyze","review"]);
    assert.match(await run(()=>document.querySelector(".desk-body").innerText),/已核对 QA42/);
    console.log("PASS persisted two completed steps before interrupting Electron during the third");
    return;
  }
  await has('.desk-job [data-state="paused"]');
  await click(".desk-job");
  await has('.desk-panel [data-state="paused"]');
  assert.deepEqual(calls,[]);
  await snapshot("recovered");
  await byText(".desk-footer button","确认继续");
  await has('.desk-panel [data-state="complete"]');
  assert.deepEqual(calls,["review","report"]);
  assert.match(await run(()=>document.querySelector(".desk-body").innerText),/QA42 阶段完成/);
  console.log("PASS cold restart pauses the queue and resumes only unfinished steps after approval");
}
