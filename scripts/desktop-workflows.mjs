// Real application UI, IPC and files in the profile owned by agent-dialog-smoke.
// Only artificial documents, model replies and a local, intercepted school host are used.
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";

export async function desktopChecks(env) {
  const {run,win,click,has,wait}=env;
  const snapshot=async(name,width=1410,height=900,theme="light")=>{
    // Viewport and theme are test inputs, including when screenshots are not saved.
    win.setContentSize(width,height);
    await run(theme=>{document.documentElement.dataset.theme=theme;},theme);
    await pause(500);
    if(!process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR)return;
    // On Windows, Viz may briefly lose the old surface after the window resizes.
    // Wait for a fresh frame and retain the actual screenshot assertion on every attempt.
    for(let attempt=0;;attempt++){
      try{
        const page=await win.webContents.capturePage();
        if(page.isEmpty())throw Error("Empty screenshot");
        await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,name+".png"),page.toPNG());
        break;
      }catch(error){
        if(attempt>=2||!/UnknownVizError|Empty screenshot/.test(String(error)))throw error;
        win.webContents.invalidate();await pause(250*(attempt+1));
      }
    }
  };
  const choose=async(selector,value)=>{
    await has(selector);
    await run((q,v)=>{
      const sel=document.querySelector(q);
      sel.value=v;sel.dispatchEvent(new Event("change",{bubbles:true}));
    },selector,value);await pause(110);
  };
  const byText=async(selector,label)=>{
    const perform=press=>run((q,v,press)=>{
      const target=Array.from(document.querySelectorAll(q)).find(b=>!b.disabled&&b.checkVisibility()&&b.textContent.trim()===v);
      if(press)target?.click();
      return !!target;
    },selector,label,press);
    await wait(()=>perform(false),"enabled "+label);await perform(true);await pause(125);
  };
  const tools=async tool=>{
    if(!await run(()=>!!document.querySelector('.toolbox-trigger[aria-expanded="true"]')))await click(".toolbox-trigger");
    await click('.sidebar-tools [data-tool="'+tool+'"]');
    if(await run(()=>!!document.querySelector('.toolbox-trigger[aria-expanded="true"]')))await click(".toolbox-trigger");
  };
  const reload=async()=>{
    await new Promise(resolve=>{win.webContents.once("did-finish-load",resolve);win.webContents.reload();});
    await has(".sidebar-new-conversation button:enabled");await pause(280);
  };
  const actions={...env,choose,byText,snapshot,tools,reload};
  if(process.argv.includes("--launchpad"))return (await import("./launchpad-smoke.mjs")).launchpadChecks(actions);
  if(process.argv.includes("--calculator"))return (await import("./calculator-smoke.mjs")).calculatorChecks(actions);
  if(process.argv.includes("--calculator-sources"))return (await import("./calculator-sources-smoke.mjs")).sourceChecks(actions);
  if(process.argv.includes("--calculator-interaction"))return (await import("./calculator-interaction-smoke.mjs")).interactionChecks(actions);
  if(process.argv.includes("--edge-panels"))return (await import("./edge-panels-smoke.mjs")).panelChecks(actions);
  if(process.argv.includes("--reading-scale"))return (await import("./reading-scale-smoke.mjs")).readingScale(actions);
  if(process.argv.includes("--reading-http"))return (await import("./reading-http-smoke.mjs")).readingHttp(actions);
  if(process.argv.includes("--reading-upgrade"))return (await import("./reading-upgrade-smoke.mjs")).readingUpgrade(actions);
  if(process.argv.includes("--reading-room"))return (await import("./reading-room-smoke.mjs")).readingChecks(actions);
  if(process.argv.includes("--concept-graph"))return (await import("./concept-graph-smoke.mjs")).graphChecks(actions);
  if(process.argv.includes("--upgrade-prepare")||process.argv.includes("--upgrade-check"))
    return (await import("./research-upgrade-smoke.mjs")).upgradeStudy(actions);
  if(process.argv.includes("--task-recovery"))return (await import("./research-continuity-smoke.mjs")).recovery(actions);
  if(process.argv.includes("--continuity"))return (await import("./research-continuity-smoke.mjs")).continuity(actions);
  if(process.argv.includes("--sections"))return sections(actions);
  return journey(actions);
}

async function railDrag({win,run,wait,click}) {
  const inspect=()=>run(()=>{
    const node=document.querySelector(".rail-divider");
    const rect=node.getBoundingClientRect();
    const sidebar=document.querySelector(".sidebar").getBoundingClientRect();
    const pane=document.querySelector(".workspace-pane").getBoundingClientRect();
    const grip=getComputedStyle(node,"::after");
    return {
      x:Math.round(rect.x+rect.width/2), y:Math.round(rect.y+rect.height/2),
      width:Math.round(sidebar.width), aligned:Math.abs(rect.left-sidebar.right)<1 && Math.abs(rect.right-pane.left)<1,
      dragging:node.hasAttribute("data-drag"), height:parseFloat(grip.height), opacity:Number(grip.opacity),
      saved:Object.entries(localStorage).find(([key])=>key.endsWith("sidebar-width"))?.[1],
    };
  });
  const inspector=win.webContents.debugger;
  inspector.attach("1.3");
  try {
    await click('button[aria-label="项目"]');
    await pause(350);
    const start=await inspect();
    const mouse=(type,x,down)=>inspector.sendCommand("Input.dispatchMouseEvent",{
      type,x,y:start.y,button:"left",buttons:down?1:0,clickCount:type==="mouseMoved"?0:1,
    });
    await mouse("mouseMoved",start.x,false);
    await wait(async()=>(await inspect()).opacity>0,"visible resize grip");
    await mouse("mousePressed",start.x,true);
    await mouse("mouseMoved",start.x+60,true);
    await wait(async()=>(await inspect()).width===start.width+60,"live sidebar width");
    const wide=await inspect();
    assert(wide.dragging && wide.aligned && wide.height<=48);
    assert.equal(wide.saved,start.saved);
    await mouse("mouseMoved",start.x+20,true);
    await wait(async()=>(await inspect()).width===start.width+20,"live inward resize");
    assert((await inspect()).aligned);
    if(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR){
      await pause(220);
      const capture=await win.webContents.capturePage({x:0,y:0,width:start.x+96,height:start.y*2});
      await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,"rail-drag.png"),capture.toPNG());
    }
    await inspector.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await inspector.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await mouse("mouseReleased",start.x+20,false);
    await wait(async()=>{const r=await inspect();return !r.dragging && r.width===start.width && r.saved===start.saved;},"Esc restores width");
    await mouse("mousePressed",start.x,true);
    await mouse("mouseMoved",start.x+45,true);
    await mouse("mouseReleased",start.x+45,false);
    await wait(async()=>{const r=await inspect();return r.width===start.width+45 && Number(r.saved)===r.width && r.aligned;},"persist on release");
    await mouse("mouseMoved",start.x+170,false);
    await wait(async()=>(await inspect()).opacity===0,"idle grip hidden");
    await inspector.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});
    await inspector.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});
    await wait(async()=>{const r=await inspect();return r.width===start.width+33 && r.opacity>0;},"keyboard cue after mouse input");
    await run(()=>document.querySelector(".rail-divider").dispatchEvent(new MouseEvent("dblclick",{bubbles:true})));
    await wait(async()=>(await inspect()).width===start.width,"reset after drag");
    await click('button[aria-label="最近"]');
    console.log("PASS live resize with short grip in the gutter, Escape, persistence and reset");
  } finally { inspector.detach(); }
}

async function sections({click,input,send,mock,wait,done,fresh,run,snapshot,has,byText,reload,choose,win}){
  await railDrag({win,run,wait,click});
  mock("ai:generate",async()=>"示例结果已完成。");
  await send("核对本周的色谱记录");await done(1);await fresh();
  await send("整理项目申请书");await done(1);
  await click('[aria-label="新建分区"]');
  await input(".section-editor input","重点研究");
  await click(".section-editor [type=submit]");
  await has('.rail-section[aria-label="重点研究"]');
  await click(".rail-chat .folder-edit");
  await byText("#chat-actions button","移入分区");
  await byText("#chat-actions button","重点研究");
  const group='.rail-section[aria-label="重点研究"]';
  await has(group+" .rail-chat");
  await run(selector=>{
    const transfer=new DataTransfer();
    const event=type=>new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer});
    const item=document.querySelector('.rail-section[aria-label="未分区"] .rail-chat');
    const target=document.querySelector(selector);
    item.dispatchEvent(event("dragstart"));target.dispatchEvent(event("dragover"));
    target.dispatchEvent(event("drop"));item.dispatchEvent(event("dragend"));
  },group);
  await wait(()=>run(s=>document.querySelectorAll(s+" .rail-chat").length===2,group),"dragged into section");
  await click(group+" .rail-section-toggle");
  await reload();
  await has(group+' .rail-fold[inert]');
  await click(group+" .rail-section-toggle");
  await click(group+" .rail-chat button");
  await snapshot("sections");
  await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]',"光谱分析");
  await snapshot("create-project");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await click('.rail-project-row [aria-label="管理项目 光谱分析"]');
  await byText("#chat-actions button","移入分区");await byText("#chat-actions button","重点研究");
  await has(group+" .rail-project");
  await click(group+" .rail-add-chat");
  await send("独立项目的新对话");await done(1);
  await has(group+' .rail-chat button[aria-label="独立项目的新对话"]');
  await snapshot("project-groups");
  await click(".sidebar-find [aria-label='搜索对话和工具']");
  await has(".quick-find input");
  await input(".quick-find input","文献");
  await snapshot("find-tools");
  await run(()=>document.querySelector(".quick-find").dispatchEvent(new Event("cancel",{cancelable:true})));
  await wait(()=>run(()=>!document.querySelector(".quick-find")),"search closes");
  await choose(".window-chat-project select","default-workspace");
  await has(".conversation-start");
  assert.equal(await run(()=>document.querySelector(".window-chat-project select").value),"default-workspace");
  assert(await run(s=>!!document.querySelector(s+' .rail-chat button[aria-label="独立项目的新对话"]'),group));
  await click(group+' .rail-chat button[aria-label="独立项目的新对话"]');
  await done(1);
  await click(group+" .shelf-edit");
  await byText("#chat-actions button","重命名分区");
  await input(".section-editor input","本学期");
  await click(".section-editor [type=submit]");
  await click('.rail-section[aria-label="本学期"] .shelf-edit');
  await byText("#chat-actions button","删除分区");
  await click(".section-editor [type=submit]");
  assert.equal(await run(()=>document.querySelectorAll(".rail-project").length),2);
  await click('button[aria-label="最近"]');
  assert.equal(await run(()=>document.querySelectorAll(".rail-chat").length),3);
  await fresh();
  await snapshot("recent-dark",1260,790,"dark");
  await snapshot("recent-light");
  await click(".conversation-shortcuts .home-library");
  await has(".reading-room[open]");
  await snapshot("library-empty",1300,830);
  await click('[aria-label="关闭文献工作台"]');
  await click('[aria-label="收起侧栏"]');
  await has(".rail-mini");
  await snapshot("compact",1030,720);
  await click('.rail-mini [aria-label="最近"]');
  await has(".rail-view");
  await pause(380);
  const width=()=>run(()=>document.querySelector(".sidebar").getBoundingClientRect().width);
  const previous=await width();
  await run(()=>document.querySelector(".rail-divider").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true})));
  await wait(async()=>await width()===Math.round(previous+12),"resized rail");
  await reload();
  await has(".conversation-composer textarea");
  assert.equal(await width(),Math.round(previous+12));
  await run(()=>document.querySelector(".rail-divider").dispatchEvent(new MouseEvent("dblclick",{bubbles:true})));
  await wait(async()=>await width()===previous,"reset rail");
  if(await run(()=>!window.matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)").matches)){
    // Recreate a sustained pointer movement. A late scroll after restoring the
    // sidebar can intentionally clear the highlight after a single event.
    await wait(()=>run(()=>{
      const elem=document.querySelector(".rail-view"),rect=elem.getBoundingClientRect();
      elem.dispatchEvent(new PointerEvent("pointermove",{clientX:rect.left+14,clientY:rect.top+5,bubbles:true,pointerType:"mouse"}));
      return elem.dataset.light==="true"&&Number(getComputedStyle(elem,"::after").opacity)>.9;
    }),"glass edge follows pointer");
    await run(()=>document.dispatchEvent(new PointerEvent("pointerleave")));
    assert(await run(()=>!document.querySelector(".rail-view[data-light]")));
  }
  console.log("PASS project switch, chat ownership, keyboard resize, persistence, reset and highlight");
  const inspector=win.webContents.debugger;
  inspector.attach("1.3");
  try {
    await inspector.sendCommand("Emulation.setEmulatedMedia",{features:[
      {name:"prefers-reduced-motion",value:"reduce"},{name:"prefers-reduced-transparency",value:"reduce"}
    ]});
    await wait(()=>run(()=>matchMedia("(prefers-reduced-motion: reduce)").matches &&
      getComputedStyle(document.querySelector(".sidebar")).backdropFilter==="none"),"reduced effects");
    await click('[aria-label="项目"]');
    await run(()=>document.querySelector(".rail-view").dispatchEvent(new PointerEvent("pointermove",{bubbles:true,pointerType:"mouse"})));
    await pause(100);
    assert(await run(()=>!document.querySelector(".rail-view[data-light]") &&
      getComputedStyle(document.querySelector(".rail-list")).animationName==="none"));
    console.log("PASS reduced transparency and motion preferences");
  }finally{
    await inspector.sendCommand("Emulation.setEmulatedMedia",{features:[]});
    inspector.detach();
  }
  console.log("PASS both tabs, group drag, menu, reload, nested projects, edit and ungroup without deleting records");
  await click('.sidebar-footer button[aria-label="设置"]');
  await byText('.settings-tabs button',"使用教程");await has(".tutorial-panel");
  await choose('[aria-label="教程分类"]',"阅读与知识网络");
  for(const id of ["reading-catalog","reading-bilingual","reading-clips","reading-joint","reading-comparison","knowledge"]){
    await click('[data-lesson="'+id+'"]');
    await wait(()=>run(id=>{
      const image=document.querySelector(".tutorial-article .tutorial-thumbnail img");
      return image?.complete && image.naturalWidth>500 && image.src.endsWith("/"+(id==="knowledge"?"reading-terms":id)+".png");
    },id),"bundled tutorial illustration "+id);
  }
  await input('[aria-label="搜索教程"]',"联合问答");
  await has('[data-lesson="reading-joint"][aria-current="page"]');
  await snapshot("tutorial-reading",1390,890);
  await click(".tutorial-thumbnail");await has(".tutorial-zoom[open]");
  await click('.tutorial-zoom[open] [aria-label="关闭大图"]');
  await input('[aria-label="搜索教程"]',"");
  await choose('[aria-label="教程分类"]',"图形计算器");
  const math=await run(()=>Array.from(document.querySelectorAll("[data-lesson]"),b=>b.dataset.lesson));
  assert.equal(math.length,12);
  const loaded=new Set();
  for(const id of math){
    assert(id.startsWith("calculator-"));
    await click('[data-lesson="'+id+'"]');
    await wait(()=>run(id=>{
      const image=document.querySelector(".tutorial-article .tutorial-thumbnail img");
      return document.querySelector('[data-lesson="'+id+'"]').getAttribute("aria-current")==="page"&&
        image?.complete&&image.naturalWidth>1000&&image.src.includes("/calc-");
    },id),"illustrated calculation lesson "+id);
    loaded.add(await run(()=>document.querySelector(".tutorial-article .tutorial-thumbnail img").src));
  }
  assert.equal(loaded.size,math.length);
  await input('[aria-label="搜索教程"]',"热传导");
  await has('[data-lesson="calculator-models"][aria-current="page"]');
  await snapshot("tutorial-calculator",1390,890);
  await click(".tutorial-thumbnail");await has(".tutorial-zoom[open]");
  await click('.tutorial-zoom[open] [aria-label="关闭大图"]');
  console.log("PASS all 12 distinct calculator tutorial illustrations, searchable examples and enlarged preview");
  await click(".settings-header .icon-button");
  console.log("PASS six reading-room tutorial screenshots, keyword navigation and enlarged preview");
}

async function journey({run,wait,click,byText,snapshot,mock,has,input,tools,send,done,reload,choose,fresh}){
  const calls=[];
  const records=["催化剂筛选与条件优化","反应条件对选择性的影响"].map((title,i)=>({
    id:"rec"+i,title:title+" · QxStudy",abstract:"QxStudy reaction QA experimental design",year:2024+i,
    doi:"10.9999/qx"+i,authors:[],sources:["crossref"],supplements:[],
  }));
  mock("literature:search",async()=>{calls.push("search");return {records,sourcesUsed:["crossref"]};});
  mock("literature:verify-dois",async()=>({found:records,lookupFailed:[],notFound:[]}));
  mock("research:search",async()=>[]);
  mock("ai:generate",async(_,system,messages)=>{
    if(system.includes("条件草案编辑助手")){
      calls.push("organize");
      const {text,count}=JSON.parse(messages[0].content);
      assert.equal(count,6);
      assert(text.includes("从二十五到四十五"));
      return JSON.stringify({reactants:"样品 A 与试剂 B",target:"X",catalyst:"候选 C",fixed:"限制为同一批次",
        variables:"温度 25–45 °C，时间 1–3 h",count:6,readout:"HPLC 定量"});
    }
    if(system.includes("实验设计助手")){
      calls.push("matrix");
      const {axes,count,text}=JSON.parse(messages[0].content);
      assert.equal(count,6);
      assert(axes.length===2 && text.includes("限制为") && axes[0].min===25 && axes[0].max===45);
      return JSON.stringify({rows:[[25,1],[25,3],[35,1],[35,3],[45,1],[45,3]]});
    }
    if(system.includes("研究助理")){
      calls.push("brief");
      const sources=JSON.parse(messages[0].content).sources;
      return JSON.stringify({summary:"先比较温度和时间对目标产物收率的影响。",steps:["核对原文","分组筛选","独立复验"],
        pending:[],findings:[],ranking:sources.map((s,i)=>({source:i+1,relevance:i===1?"direct":"related",reason:"相同体系"})),
        recipe:{reactants:"样品 A 与试剂 B",target:"X",catalyst:"候选 C",fixed:"其余条件保持一致",
          variables:"温度 20–45 °C，时间 1–3 h",count:8,readout:"HPLC 外标定量",rationale:"同批比较，优先核对原文与空白。"},
        proposal:{baseline:"待确认基线",controls:"核对对照",readout:"观察产率",decision:"独立复验"}});
    }
    if(system.includes("查看真实工具结果"))return "建议优先复验表现较好的组，并核对平行测量是否一致。";
    return "{}";
  });
  await tools("design"); await has(".guide-start");
  await snapshot("guided-start");
  await input('.guide-start textarea',"我想研究 QxStudy 反应，目标产物是 X");
  await click(".guide-start button[type=submit]");
  const area='.guide-record textarea[aria-label="首轮实验条件"]';
  await has(area);
  assert.deepEqual(calls,["search","brief"]);
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix").length),0);
  assert.match(await run(q=>document.querySelector(q).value,area),/候选 C/);
  await snapshot("guided-evidence");
  await snapshot("guided-dark",1200,795,"dark");
  await snapshot("guided-narrow",1024,710);
  await snapshot("guided-evidence");
  await input(area,"反应物：样品 A 与试剂 B\n催化剂：候选 C\n目标产物：X\n温度限制为 25–45 °C，时间 1–3 h，共 6 组。");
  await wait(()=>run(()=>document.querySelector('[aria-label="首轮组数"]').value==="6"),"size from natural language");
  await click('.guide-record .screening-edit .primary-button:enabled');
  await has(".guide-record .study-matrix");
  assert.deepEqual(calls,["search","brief","matrix"]);
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix tbody tr").length),6);
  assert.match(await run(()=>document.querySelector(".study-matrix").innerText),/AI 选点/);
  await snapshot("guided-matrix");
  console.log("PASS actual proposal editing and validated model matrix after separate approval");
  await byText(".result-entry button","填入实测");
  for(const [i,value] of [32,48,57,70,65,72].entries()){
    await input('input[aria-label="R1-0'+(i+1)+' 产率"]',String(value));
  }
  await click(".result-entry button[type=submit]");
  await has(".journey-opt");
  assert.match(await run(()=>document.querySelector(".journey-best").innerText),/72%/);
  assert(!await run(()=>document.querySelector(".guide-record").innerText.includes("R2-01")));
  await input('input[aria-label="下一轮组数"]',"3");
  await snapshot("guided-feedback");
  const inspect=await run(()=>{
    const first=document.querySelector('.round-plot g[role="button"]');
    first.dispatchEvent(new MouseEvent("click",{bubbles:true}));
    return !!first;
  });
  assert(inspect);
  await wait(()=>run(()=>document.querySelector(".round-inspect")?.textContent.includes("R1-01")),"interactive measurements");
  await byText(".journey-opt button","贝叶斯优化");
  await wait(()=>run(()=>document.querySelector(".guide-record")?.innerText.includes("R2-03")),"first Bayesian result");
  assert.match(await run(()=>document.querySelector(".round-results").innerText),/高斯过程/);
  await snapshot("guided-bo");
  await click(".window-return");await done(4);
  if (process.argv.includes("--hplc-feedback")){
    const batch=await run(async()=>{
      const api=window.illuminate.hplc;
      const files=[["R2-02",820],["other-03",780],["R2-01",770]].map(([id,area])=>({
        path:id+".csv",bytes:new TextEncoder().encode("Sample,RT (min),Peak Area\n"+id+",1.2,"+area)
      }));
      let b=await api.drop(files);
      b=await api.calibration(b.id,b.revision,{compound:"X",source:"Synthetic curve",points:[],
        retentionMin:1.2,slope:1000,intercept:0,correlation:1,rangeMgMl:[0.1,1]});
      const config={...b.config,reaction:{initialMmol:1,dilutionFactor:1,volumeMl:100},
        analytes:[{...b.config.analytes.find(a=>a.name==="X"),role:"product",retentionMin:1.2,
          molecularWeight:100,productPerSubstrate:1,curveID:b.curves.at(-1).id}]};
      b=await api.save(b.id,b.revision,config);
      return {id:b.id,issues:b.analysis.warnings.map(w=>w.code), rows:b.analysis.results.map(r=>
        ({id:r.id,sample:r.sample,value:r.measurements[0]?.yieldPct}))};
    });
    assert.deepEqual(batch.issues,[]);
    assert.equal(batch.rows.length,3);
    assert.equal(Math.round(batch.rows.find(r=>r.sample==="R2-02").value),82);
    await byText(".conversation-message:last-child .result-entry button","导入数据");
    await choose('[aria-label="已有 HPLC 批次"]',batch.id);
    await has('[aria-label="对应样品 R2-03"]');
    assert.equal(await run(()=>document.querySelector('[aria-label="对应样品 R2-03"]').value),"");
    await choose('[aria-label="对应样品 R2-03"]',batch.rows.find(r=>r.sample==="other-03").id);
    assert(await run(()=>document.querySelector(".batch-linker .primary-button").disabled),"manual selection requires a distinct acknowledgement");
    await click(".batch-manual input");
    await run(()=>document.querySelector(".batch-linker").scrollIntoView({block:"center"}));
    await snapshot("hplc-linker");
    await byText(".batch-linker button","确认回填 3 组并分析");
    await done(5);
    await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .journey-best")?.innerText.includes("82%")),"matched quantified result");
    assert.match(await run(()=>document.querySelector(".conversation-message:last-child").textContent),/other-03/);
    console.log("PASS real HPLC CSV import, calibration, exact matches and independent verification of manual mapping");
  }else{
    await send("R2-01 产率 77%，R2-02 产率 82%，R2-03 产率 78%");await done(5);
  }
  await has(".conversation-message:last-child .journey-opt");
  await byText(".conversation-message:last-child .journey-opt button","贝叶斯优化");
  await done(6);
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child")?.innerText.includes("R3-01")),"second Bayesian round");
  await send("R3-01 产率 83%，R3-02 产率 80%");await done(7);
  await byText(".conversation-message:last-child .journey-buttons button","结束并汇总");
  await done(8);
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .journey-best")?.innerText.includes("83%")),"best measured only");
  await snapshot("guided-final");
  await byText(".conversation-message:last-child button","进一步分析");
  await has(".numeric-main");
  await wait(()=>run(()=>document.querySelector(".numeric-main")?.innerText.includes("产率")),"final table in analytics");
  await snapshot("guided-analysis");
  await click(".window-return");await done(8);
  await reload();
  if(!await run(()=>!!document.querySelector(".conversation-message")))await click(".rail-chat .sidebar-conversation-row");
  await done(8);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/83%/);
  console.log("PASS measured feedback, two rounds of GP/EI, final report, real analysis table, persisted thread");
  await fresh();
  const before=calls.length;
  await send("我想探究 QxStudy 反应，目标产物是 X");await done(1);
  assert.deepEqual(calls.slice(before),["search","brief"]);
  await input('.conversation-message:last-child textarea[aria-label="首轮实验条件"]',
    "让同一批次的样品 A 和试剂 B 反应，用候选 C 催化，目标是 X，温度从二十五到四十五摄氏度，时间一到三小时，做六组，用 HPLC 定量。");
  await byText(".conversation-message:last-child button","AI 整理条件");
  await done(2);
  assert.deepEqual(calls.slice(before),["search","brief","organize"]);
  await has('.conversation-message:last-child .screening-edit');
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix").length),0);
  await send("确认以上条件，生成首轮条件矩阵");await done(3);
  assert.deepEqual(calls.slice(before),["search","brief","organize","matrix"]);
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix tbody tr").length),6);
  await send("只查询 QxStudy 相关文献，不设计实验");await done(4);
  await has('.conversation-message:last-child .paper-number');
  await byText(".result-entry button","填入实测");
  const reading='input[aria-label="R1-02 产率"]';
  await input(reading,"0");
  await click(".conversation-message:has(.result-entry) .result-tile");
  await has(".research-result "+reading);
  assert.equal(await run(s=>document.querySelector(s).value,".research-result "+reading),"0");
  await input(".research-result "+reading,"42");
  await click(".result-back");
  await done(4);
  await has(".conversation-message "+reading);
  assert.equal(await run(s=>document.querySelector(s).value,".conversation-message "+reading),"42");
  console.log("PASS unsent measurements, including zero, survive switching between chat and study details");
  await click(".result-entry button[type=submit]");await done(5);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child .journey-best").innerText),/42%/);
  console.log("PASS natural-language study, AI organizes edits, chat approves matrix, interleaved lookup and manual feedback");
}
