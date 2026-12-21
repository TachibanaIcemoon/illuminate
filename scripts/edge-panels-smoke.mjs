import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {seedReadingLibrary} from "./reading-room-smoke.mjs";

export async function panelChecks(env) {
  const {run,click,has,wait,snapshot,input,win,mock} = env;
  let requests=0;
  mock("ai:generate",async()=>{requests++;throw Error("No automatic request");});
  await seedReadingLibrary(env);
  const shell=".illuminate-shell";
  const tab=id=>'[data-edge-trigger="'+id+'"]';
  const panel=()=>run(()=>Array.from(document.querySelectorAll(".window-toolbar [data-edge-trigger][aria-expanded=true]"),n=>n.dataset.edgeTrigger).join("+"));
  const key=(code,ctrlKey=true)=>run((code,ctrlKey)=>{
    const node=document.activeElement??document.body;
    node.dispatchEvent(new KeyboardEvent("keydown",{code,key:code.startsWith("Key")?code.slice(3).toLowerCase():code,
      ctrlKey,bubbles:true,cancelable:true}));
  },code,ctrlKey);
  const escape=()=>key("Escape",false);
  const state=async(expected="")=>{
    await wait(async()=>await panel()===expected,"toolbar panels "+(expected||"closed"));
    await delay(350);
    const flags=await run(()=>{
      const main=document.querySelector(".workspace-pane").getBoundingClientRect();
      const header=document.querySelector(".window-toolbar").getBoundingClientRect();
      const boxes=[...document.querySelectorAll("[data-edge-panel]:not(.rail-divider)")].filter(n=>!n.inert);
      const buttons=[...document.querySelectorAll("[data-edge-trigger]")];
      return {
        visible:boxes.map(n=>n.dataset.edgePanel).sort(),
        fits:boxes.every(n=>{
          const b=n.getBoundingClientRect();
          return n.checkVisibility({visibilityProperty:true})&&b.left>=0&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1&&
            n.scrollWidth<=n.clientWidth+2&&(n.dataset.edgePanel==="assistant"?b.left>=main.right:b.right<=main.left);
        }),
        buttons:buttons.length>=2&&buttons.every(n=>{
          const b=n.getBoundingClientRect();
          return n.closest(".window-toolbar")&&b.width>0&&b.right<=header.right+1&&b.top>=header.top&&
            b.bottom<=header.bottom+1&&n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
        }),
        room:main.width>=520&&main.right<=innerWidth
      };
    });
    assert.deepEqual(flags,{visible:expected?expected.split("+").sort():[],fits:true,buttons:true,room:true});
  };
  const geometry=()=>run(()=>{
    const frame=document.querySelector(".pdf-reader__workspace");
    const sheet=document.querySelector('[data-page-number="1"]').getBoundingClientRect();
    const main=document.querySelector(".workspace-pane").getBoundingClientRect();
    return {width:main.width,overflow:frame.scrollWidth-frame.clientWidth,
      anchor:(frame.getBoundingClientRect().top+frame.clientHeight/2-sheet.top)/sheet.height,
      top:frame.scrollTop,page:document.querySelector('[aria-label="当前页码"]').value};
  });
  const toggleMotion=async(id,open)=>{
    const measurement=await run(async id=>{
      const area=document.querySelector(".workspace-pane");
      const btn=document.querySelector('[data-edge-trigger="'+id+'"]');
      const shell=document.querySelector(".illuminate-shell");
      const samples=[],start=performance.now(),initial=area.getBoundingClientRect().width;
      btn.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}));
      do {
        await new Promise(ok=>requestAnimationFrame(ok));
        const body=area.getBoundingClientRect(),node=document.querySelector('[data-edge-panel="'+id+'"]:not(.rail-divider)');
        const r=node?.getBoundingClientRect();
        const on=node&&getComputedStyle(node).visibility==="visible"&&r.width>0;
        samples.push({width:body.width,x:on?r.x:null,
          overlap:on?Math.max(0,id==="assistant"?body.right-r.left:r.right-body.left):0,
          anim:shell.getAnimations().some(a=>a.transitionProperty==="grid-template-columns")});
      } while (performance.now()-start<450&&samples.length<100);
      return {id,initial,final:samples.at(-1).width,maxOverlap:Math.max(...samples.map(s=>s.overlap)),
        animated:samples.some(s=>s.anim),steps:new Set(samples.map(s=>s.width)).size,
        travel:new Set(samples.filter(s=>s.x!==null).map(s=>s.x)).size,
        reduced:matchMedia("(prefers-reduced-motion: reduce)").matches};
    },id);
    console.log("Motion",JSON.stringify(measurement));
    assert(measurement.maxOverlap<=1,"panel overlaps content");
    assert((open?measurement.initial-measurement.final:measurement.final-measurement.initial)>170);
    if(!measurement.reduced)assert(measurement.animated&&measurement.steps>=3&&measurement.travel>=3,JSON.stringify(measurement));
  };
  const pointer=(q,t,buttons=0)=>run((q,t,buttons)=>document.querySelector(q).dispatchEvent(
    new PointerEvent(t,{pointerType:"mouse",isPrimary:true,buttons,bubbles:true,cancelable:true})),q,t,buttons);
  const ready='.pdf-reader__page-surface[data-page-number="1"][data-render-state="ready"]';
  await has(ready);
  win.setContentSize(1470,924);
  await delay(420);
  await snapshot("focus",1470,924);
  await state();
  assert.equal(await run(()=>document.querySelectorAll("[data-edge-trigger]").length),3);
  await pointer(tab("navigation"),"pointerover");
  await delay(390);assert.equal(await panel(),"","hover never rearranges the page");
  await pointer(tab("navigation"),"pointerout");
  for(const id of ["navigation","shelf","assistant"]){
    await toggleMotion(id,true);await state(id);
    await snapshot(id==="shelf"?"paper-list":id,1470,924);
    if(id==="assistant"){
      await click('.workspace-ai-dock-mode-switch [role=tab]:last-child');
      await has(".workspace-ai-dock-paper-slot .assistant-tabs");
      await snapshot("notes",1470,924);
      await click(tab("shelf"));await state("shelf+assistant");
      await snapshot("wide",1470,924);
      await click(tab("shelf"));await state("assistant");
      await click('.workspace-ai-dock-mode-switch [role=tab]:first-child');
    }
    await toggleMotion(id,false);await state();
  }
  await run(()=>document.querySelector(".pdf-reader__workspace").scrollTop=335);await delay(180);
  const original=await geometry();assert(original.top>0&&original.width>1300);
  const anchored=async()=>{
    const value=await geometry();
    assert(Math.abs(value.anchor-original.anchor)<.007,JSON.stringify({value,original}));
    assert.equal(value.page,original.page);assert.equal(value.overflow,0);
    return value;
  };
  await key("KeyB");await state("navigation");assert((await anchored()).width<original.width-200);
  await key("KeyL");await state("shelf");
  assert.equal(await run(()=>document.activeElement.id),"paper-search");
  const resize=()=>run(()=>document.getElementById("workspace-shelf").getBoundingClientRect().width);
  const before=await resize();
  await run(()=>document.querySelector('[data-edge-panel=shelf][role=separator]').focus());
  await key("ArrowRight",false);await delay(95);assert.equal(await resize(),Math.round(before)+12);
  await key("Home",false);await delay(95);assert.equal(await resize(),before);
  await input("#paper-search","NoSuchPaper");
  await has(".paper-list .compact-empty-state");
  await anchored();
  await input("#paper-search","Solvent");
  await key("Backslash");await state("shelf+assistant");
  assert((await anchored()).width<original.width-600);
  await snapshot("both",1470,924);
  const composer=".workspace-ai-dock-composer-form textarea";
  await input(composer,"尚未发送的阅读问题");
  await pointer(".pdf-reader__workspace","pointerdown",1);
  await state("shelf+assistant");
  await escape();await state("shelf");
  await key("Backslash");await state("shelf+assistant");
  assert.equal(await run(q=>document.querySelector(q).value,composer),"尚未发送的阅读问题");
  await key("Backslash");await state("shelf");
  assert.equal(await run(()=>document.querySelector("#paper-search").value),"Solvent");
  await input("#paper-search","");await click(".paper-row");await state();
  assert(Math.abs((await anchored()).top-original.top)<=2,"returns to the exact reading position");
  // A second click during a slide should reverse it from the current position.
  for(const id of ["navigation","shelf","assistant"]){
    await run(q=>document.querySelector(q).click(),tab(id));
    await delay(65);
    await run(q=>document.querySelector(q).click(),tab(id));
    await state();await anchored();
  }
  console.log("PASS rapid reversal restores reading anchor for each column");
  console.log("PASS top controls, no hover, geometry during animation, shortcuts, resize, focus, reading anchor and drafts");
  await key("KeyL");await key("Backslash");await state("shelf+assistant");
  win.setContentSize(1024,720);await state("assistant");
  await key("KeyL");await state("shelf");
  await snapshot("papers-small",1024,720,"dark");
  await click(tab("assistant"));await state("assistant");
  await snapshot("assistant-small",1024,720,"dark");
  assert(await run(()=>{
    const model=document.querySelector(".workspace-ai-dock-toolbar .research-model-button");
    const send=document.querySelector(".workspace-ai-dock-toolbar .chat-send");
    return model.scrollWidth<=model.clientWidth+1 && Math.abs(model.getBoundingClientRect().top-send.getBoundingClientRect().top)<4;
  }),"default model remains readable on the same row as send");
  await escape();await state();
  const cdp=win.webContents.debugger;cdp.attach("1.3");
  try{
    await cdp.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"},{name:"prefers-reduced-transparency",value:"reduce"}]});
    await key("KeyB");await state("navigation");
    const styles=await run(()=>{const n=document.getElementById("main-navigation"),s=getComputedStyle(n);
      return [s.backdropFilter,n.getAnimations().some(a=>a.playState==="running"),s.transform];});
    assert.deepEqual(styles,["none",false,"none"]);await escape();
  }finally{cdp.detach();}
  await state();
  await key("KeyB");await state("navigation");await click(".sidebar-footer button");
  await has(".settings-window");await key("KeyL");await delay(140);assert.equal(await panel(),"");
  await click(".settings-footer button[type=button]");await wait(()=>run(()=>!document.querySelector(".settings-window")),"close settings");
  await key("KeyB");await state("navigation");
  if(await run(()=>!document.querySelector(".toolbox-trigger").matches("[aria-expanded=true]")))await click(".toolbox-trigger");
  await click('[data-tool=hplc]');await has(".hplc-tabs");await state();
  assert(!await run(q=>!!document.querySelector(q),tab("shelf")));
  await key("KeyL");await delay(100);assert.equal(await panel(),"");
  const stable=()=>run(()=>{const n=document.querySelector(".workspace-pane").getBoundingClientRect();return [n.left,n.width];});
  const main=await stable();await key("Backslash");await state("assistant");assert((await stable())[1]<main[1]-250);
  await snapshot("hplc",1280,816);
  await click(tab("assistant"));await state();
  assert.equal(requests,0);
  assert(await run(q=>document.querySelector(q).clientWidth>=document.querySelector(q).scrollWidth,shell));
  console.log("PASS compact dark layout, reduced motion and transparency, modal shortcut isolation, HPLC handoff and no model requests");
  await key("KeyB");await state("navigation");
  await click(".toolbox-trigger");await click('[data-tool=wavefunction]');await has(".wf-main");
  await has(tab("shelf"));await key("KeyL");await state("shelf");
  await has(".tool-shelf-body .wf-library select");
  await snapshot("wavefunction",1350,845);
  await escape();await state();
  await key("KeyB");await state("navigation");
  await click(".toolbox-trigger");await click('[data-tool=structure]');await has(".molecule-workspace");
  await has(tab("shelf"));await key("KeyL");await state("shelf");
  await has(".tool-shelf-body .molecule-projects");
  await snapshot("trajectory-list",1350,845);await escape();await state();
  await key("KeyB");await state("navigation");await click(".toolbox-trigger");await click('[data-tool=preview]');
  await has(ready);await state();await key("KeyL");await state("shelf");
  await input("#paper-search","Periodic calculations");await key("Enter",false);await state();
  assert(await run(()=>document.querySelector(".paper-row[data-selected=true]")?.textContent.includes("Periodic calculations")));
  await key("KeyB");await click(".sidebar-footer button");await env.byText(".settings-tabs button","快捷键");
  for(const [name,code,ctrlKey]of [["navigation","F8",false],["shelf","KeyJ",true],["assistant","F7",false]]){
    const q='[data-action="'+name+'"] .shortcut-key';
    await click(q);await run((s,c,ctrl)=>document.querySelector(s).dispatchEvent(new KeyboardEvent("keydown",{
      key:c,code:c,ctrlKey:ctrl,bubbles:true,cancelable:true
    })),q,code,ctrlKey);
  }
  assert(!await run(()=>!!document.querySelector(".shortcut-error")));
  await click(".settings-footer button[type=submit]");
  await wait(()=>run(()=>!document.querySelector(".settings-window")),"save remaps");
  const bindings=await run(async()=> (await window.illuminate.library.load()).preferences.shortcuts);
  assert.deepEqual([bindings?.navigation,bindings?.shelf,bindings?.assistant],["F8","Ctrl+KeyJ","F7"]);
  await env.reload();await has(tab("shelf"));await state();
  await key("KeyB");await key("KeyL");await key("Backslash");await delay(120);assert.equal(await panel(),"");
  await key("F8",false);await state("navigation");
  await key("KeyJ");await state("shelf");
  await key("F7",false);await state("shelf+assistant");await escape();await state("shelf");await escape();await state();
  assert.equal(requests,0);
  console.log("PASS trajectory and wavefunction shelves, keyboard search selection, single and chord remaps persist after reload");
}
