// Reproduce an imported legacy draft inside a disposable, network-disabled Electron profile.
// Numerical input is synthetic UI test data, never a recommendation.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";

export async function formulationChecks({mock,send,done,win,run,wait,has,input,click}){
  const folder=process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
  const shot=async(name,selector)=>{
    if(!folder)return;
    await run(s=>document.querySelector(s).scrollIntoView({block:"center",behavior:"instant"}),selector);
    await pause(400);
    const rect=await run(s=>{
      const {x,y,width,height}=document.querySelector(s).getBoundingClientRect();
      return {x:Math.max(0,Math.floor(x)-4),y:Math.max(0,Math.floor(y)-4),
        width:Math.min(innerWidth,Math.ceil(width)+8),height:Math.min(innerHeight,Math.ceil(height)+8)};
    },selector);
    await writeFile(join(folder,"mix-"+name+".png"),(await win.webContents.capturePage(rect)).toPNG());
  };
  const editor=".conversation-message:last-child .screening-edit";
  const area=editor+' textarea[aria-label="首轮实验条件"]';
  const button=editor+" .journey-fields .primary-button";
  const value=selector=>run(s=>document.querySelector(s).value,selector);
  const select=async(selector,v)=>{
    await has(selector);
    await run((s,v)=>{const el=document.querySelector(s);el.value=v;el.dispatchEvent(new Event("change",{bubbles:true}));},selector,v);
    await pause(90);
  };
  const mockData={reactants:"HMF",catalyst:"[Cu(MeCN)₄]OTf、MeObpy、ABNO、DMAP",
    fixed:"MeCN（溶剂）、空气、温度 室温",variables:"待确认",readout:"待确认",count:4};
  const calls=[];
  mock("literature:search",async()=>({records:[],warnings:[],sourcesUsed:[]}));
  mock("research:search",async()=>[]);
  mock("ai:generate",async(_,system,messages)=>{
    if(system.includes("条件草案编辑助手")){
      calls.push("organize");
      return JSON.stringify({...mockData,variables:"催化剂选 A、B，温度 20–40 °C"});
    }
    if(system.includes("实验设计助手")){
      calls.push(JSON.parse(messages[0].content));
      return JSON.stringify({rows:[[1,"wrong"]]});
    }
    if(system.includes("化学研究助理"))return JSON.stringify({summary:"合成测试，仅演示组分设置。",steps:[],pending:[],recipe:mockData});
    return "{}";
  });
  if(process.argv.includes("--account-reopen")){
    const stored=await run(async()=>{
      const db=await new Promise((res,rej)=>{const q=indexedDB.open("illuminate-workbench");q.onsuccess=()=>res(q.result);q.onerror=rej;});
      const rows=await new Promise((res,rej)=>{const q=db.transaction("documents","readonly").objectStore("documents").getAll();q.onsuccess=()=>res(q.result);q.onerror=rej;});
      db.close();
      return rows.filter(row=>row.namespace==="conversations").flatMap(row=>row.record.messages).map(m=>m.study).find(s=>s?.matrix);
    });
    assert.deepEqual(stored.matrix.columns,["HMF 浓度 (mM)","ABNO 负载量（相对 HMF） (mol%)"]);
    assert.match(stored.brief.text,/DMAP（碱）/);
    assert.match(stored.brief.text,/MeObpy/);
    assert.match(stored.brief.text,/温度 室温/);
    console.log("PASS component roles, fixed materials and numerical factors persisted on restart");return;
  }
  win.setContentSize(1390,1180);
  await send("我想研究示例反应的浓度影响，请拟定实验方案");await done(1);
  await has(area);await has(".mix-line select:enabled");
  assert.equal(await run(s=>document.querySelector(s).disabled,button),true);
  assert.deepEqual(await run(()=>Array.from(document.querySelectorAll(".mix-line select"),s=>s.value)),["底物","催化剂","配体","助催化剂","添加剂"]);
  await shot("roster",editor);
  await select('[aria-label="DMAP 作用"]',"碱");
  const bind=async(name,measure,mode,values)=>{
    await click('[aria-label="设置 '+name+' 的浓度或用量"]');
    const prefix=".mix-edit ";
    await select(prefix+'[aria-label="调节项"]',measure);
    await select(prefix+'[aria-label="设置方式"]',mode);
    for(const [label,v] of Object.entries(values))await input(prefix+'[aria-label="'+label+'"]',v);
    if(name==="ABNO"){
      await select(prefix+'[aria-label="参照物"]',"HMF");
      await shot("editor",editor);
    }
    await click(".mix-apply");
    assert(!await run(()=>!!document.querySelector(".mix-edit")),"amount must apply");
  };
  await bind("HMF","浓度","levels",{"离散水平":"10、20"});
  await bind("ABNO","负载量","range",{"下限":"1","上限":"3","步长":"1"});
  await bind("DMAP","当量","fixed",{"固定值":"1"});
  assert.match(await value(area),/DMAP 当量 1 eq/);
  assert.equal(await run(s=>document.querySelector(s).disabled,button),false);
  await shot("preview",editor);
  win.setContentSize(820,960);await pause(300);
  assert(await run(()=>[...document.querySelectorAll(".mix-line,.mix-panel")].every(el=>el.scrollWidth<=el.clientWidth+1)));
  await shot("compact",".mix-panel");
  win.setContentSize(1390,1180);await pause(340);
  await click(editor+" .brief-arrange");await done(2);
  await has(area);
  assert.match(await value(area),/HMF 浓度 10、20 mM/);
  assert.doesNotMatch(await value(area),/催化剂选|20–40/);
  await click(button);await done(3);
  await has(".screening-grid tbody");
  const rows=await run(()=>Array.from(document.querySelectorAll(".screening-grid tr"),r=>Array.from(r.cells,c=>c.innerText)));
  assert.deepEqual(rows[0],["样品编号","HMF 浓度 (mM)","ABNO 负载量（相对 HMF） (mol%)"]);
  assert.equal(rows.length,5);
  assert.equal(new Set(rows.slice(1).map(r=>r.slice(1).join("|"))).size,4);
  assert.equal(calls.length,2);
  assert.equal(calls[1].components.length,5);
  assert.deepEqual(calls[1].components.filter(c=>c.variable).map(c=>c.name),["HMF","ABNO"]);
  await shot("matrix",".screening-grid");
  console.log("PASS simultaneous ingredients, individual roles, concentration, loading, equivalents, rephrase and guarded 4-row matrix");
}
