import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";

export async function drawingChecks({run,mock,has,click,done,fresh,wait,win,target,send}){
  let calls=0;
  mock("ai:generate",async()=>{calls++;throw Error("Fixture: offline");});
  const snapshot=async (name,selector)=>{
    const folder=process.env.ILLUMINATE_DRAW_EVIDENCE;
    if(!folder)return;
    await pause(380);
    const rect=selector?await run(s=>{
      const {x,y,width,height}=document.querySelector(s).getBoundingClientRect();
      return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)};
    },selector):undefined;
    await writeFile(join(folder,name+".png"),(await win.webContents.capturePage(rect)).toPNG());
  };
  const data=()=>run(async()=>{
    const db=await new Promise((res,rej)=>{const r=indexedDB.open("illuminate-workbench");
      r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
    const records=await new Promise((res,rej)=>{const r=db.transaction("documents").objectStore("documents").getAll();
      r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
    db.close();
    return {
      drawings:records.filter(r=>r.namespace==="reactio-draw").map(({record:r})=>{
        const mol=JSON.parse(r.snapshot).state.mol;
        return {title:r.title,atoms:mol.atoms.length,bonds:mol.bonds.length,orders:mol.bonds.map(b=>b.order)};
      }),
      models:records.filter(r=>r.namespace==="modeling").map(({record:r})=>({
        id:r.id,title:r.title,atoms:r.atoms.map(a=>a.element).sort().join(""),
        orders:r.bonds.map(b=>b.order).sort().join(""),finite:r.atoms.every(a=>a.position.every(Number.isFinite))})),
    };
  });
  await send("帮我画一个苯炔，并生成对应的·3D结构给我看看");await done(1);
  const first=await data();
  assert.equal(calls,0);assert.equal(first.drawings.length,1);assert.equal(first.models.length,1);
  assert.equal(first.models[0].atoms,"CCCCCCHHHH");assert(first.models[0].finite);
  assert.equal(first.models[0].orders,"1111111223");
  assert.equal(first.drawings[0].atoms,6);
  assert.equal(first.drawings[0].orders.sort().join(""),"111223");
  await has(".reactio-chat-card img");
  await has('.chat-model [data-atoms="10"] canvas');
  await wait(()=>run(()=>document.querySelector(".chat-model figcaption").innerText.includes("C₆H₄")),"formula");
  await snapshot("benzyne",".chat-structures");
  const downloads=new Map();
  win.webContents.session.on("will-download",(_,item)=>{
    const filename=item.getFilename();
    if (!/^苯炔\.(?:cdx|cdxml|mol|sdf)$/.test(filename)) { item.cancel(); return; }
    item.setSavePath(join(process.env.ILLUMINATE_QA_PROFILE,filename));
    item.once("done",(_,state)=>downloads.set(filename,state));
  });
  const confirmDownload=async ext=>{
    const name="苯炔."+ext;
    await wait(()=>downloads.has(name),"download "+ext);
    assert.equal(downloads.get(name),"completed");
    const {readFile}=await import("node:fs/promises");
    const bytes=await readFile(join(process.env.ILLUMINATE_QA_PROFILE,name));
    if(ext==="mol" || ext==="sdf"){
      const rows=bytes.toString("utf8").split(/\r?\n/);
      assert.match(rows[1],/3D/);
      assert.deepEqual(rows[3].trim().split(/\s+/).slice(0,2),["10","10"]);
      assert.equal(rows.slice(14,24).filter(row=>Number(row.slice(6,9))===3).length,1);
    }
    if(ext==="cdx") assert.equal(bytes.toString("ascii",0,8),"VjCD0100");
    if(ext==="cdxml") assert.match(bytes.toString("utf8"),/<CDXML/);
    if(process.env.ILLUMINATE_DRAW_EVIDENCE)await writeFile(join(process.env.ILLUMINATE_DRAW_EVIDENCE,"benzyne."+ext),bytes);
  };
  for(const ext of ["cdx","cdxml","mol"]){
    await run(label=>[...document.querySelectorAll(".chat-structures button")].find(b=>b.textContent===label).click(),"下载 "+ext.toUpperCase());
    await confirmDownload(ext);
  }
  const camera=()=>run(()=>document.querySelector(".chat-model canvas").toDataURL());
  const before=await camera();
  const point=await run(()=>{const box=document.querySelector(".chat-model canvas").getBoundingClientRect();return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};});
  const mouse=(type,dx,dy)=>win.webContents.sendInputEvent({type,x:point.x+dx,y:point.y+dy,button:"left",clickCount:1,modifiers:type==="mouseUp"?[]:["leftButtonDown"]});
  mouse("mouseDown",0,0);await pause(60);mouse("mouseMove",25,10);await pause(70);mouse("mouseMove",73,21);await pause(80);mouse("mouseUp",73,21);
  await pause(450);
  assert(before!==await camera(),"drag should rotate the 3D scene");
  await click(".chat-model-controls button");
  await has(".workspace-modeling .modeling-scene canvas");
  await wait(()=>run(()=>document.querySelector(".workspace-modeling input.structure-title")?.value==="苯炔"),"correct 3D document");
  await click('[data-edge-trigger=shelf]');
  await wait(()=>run(()=>document.querySelector(".tool-shelf .structure-documents button.active")?.checkVisibility({visibilityProperty:true})),"model list opens above scene");
  await click(".tool-shelf .structure-documents button.active");
  await has(".tool-shelf[inert]");
  await run(()=>{
    const select=document.querySelector('.workspace-modeling [aria-label="导出结构"]');
    select.value="sdf";select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await confirmDownload("sdf");
  console.log("PASS 2D CDX, CDXML and actual 3D MOL, SDF downloads with triple bond");
  console.log("PASS paired benzyne request, 6 carbon vertices, 4 H, two double and one triple bond, actual 3D rotation & workspace handoff");
  await send("帮我画一个苯炔",true);
  await wait(()=>run(()=>document.querySelectorAll(".workspace-ai-dock .reactio-chat-card img").length===2 &&
    !document.querySelector(".research-response-status")),"draw from the side assistant");
  await click(".window-return");await done(2);
  assert.equal((await data()).models.length,1);
  await send("再生成对应的3D结构");await done(3);
  assert.equal((await data()).models.length,2);
  assert.equal(calls,0);
  await fresh();await send("/model 乙醇");await done(1);
  await has('.chat-model [data-atoms="9"] canvas');
  await click(".chat-model-controls button");
  await wait(()=>run(()=>document.querySelector(".workspace-modeling input.structure-title")?.value==="乙醇"),"exact second model");
  await click(".window-return");await done(1);
  console.log("PASS side assistant, follow-up 3D from saved drawing, distinct model documents, zero online requests for recognized structures");

  const draw={action:"tool",tool:"reactio_draw",arguments:{title:"1,2-丙二醇",smiles:"CC(O)CO"}};
  const response="我会先绘制分子结构。\n\n"+JSON.stringify(draw);
  const stream=[];
  mock("ai:generate",async(_,system,history,_max,_id,format)=>{
    if(system.includes("意图路由"))return JSON.stringify({kind:"task",skill:"/draw"});
    const next=stream.shift();
    if(!next)throw Error("Unexpected model request");
    assert.equal(format,next.format);
    return next.text;
  });
  await fresh();
  stream.push({text:response},{text:"绘图完成。"});
  await send("请画一个1,2-丙二醇");await done(1);
  await has(".reactio-chat-card img");
  assert.equal((await data()).drawings.length,3);
  assert.equal(stream.length,0);
  await fresh();
  const invalid=response+"\n再画一个。\n"+JSON.stringify({...draw,arguments:{smiles:"C",title:"不应创建"}});
  stream.push({text:invalid},{format:"json",text:JSON.stringify(draw)},{text:"绘图完成。"});
  await send("帮我画一个1,2-丙二醇");await done(1);
  assert.equal((await data()).drawings.length,4);
  assert.equal(stream.length,0);
  assert(!await run(()=>document.querySelector(".conversation-message:last-child .markdown-text")?.innerText.includes('"action"')));
  await fresh();
  stream.push({text:invalid},{format:"json",text:invalid});
  await send("画一个1,2-丙二醇");await done(1);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/单条有效指令/);
  assert.equal((await data()).drawings.length,4);
  assert.equal(stream.length,0);
  console.log("PASS one announced call, one corrected batch, no execution of conflicting or uncorrected batches");

  await fresh();
  await run(()=>{
    const el=document.querySelector('[aria-label="研究助手权限模式"]');
    el.value="readOnly";el.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await pause(150);
  await send("帮我画一个苯炔");await done(1);
  const last=await data();
  assert.equal(last.drawings.length,4);assert.equal(last.models.length,3);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/允许工作区|只读/);
  await win.loadFile(join(target,"dist","index.html"));
  await has(".conversation-composer textarea");
  assert.equal((await data()).drawings.length,4);
  assert.equal((await data()).models.length,3);
  console.log("PASS read-only and reload");
  // Simulate the old, failed record inside the isolated test profile only.
  await run(async()=>{
    const db=await new Promise((res,rej)=>{const r=indexedDB.open("illuminate-workbench");r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
    await new Promise((res,rej)=>{
      const tx=db.transaction("documents","readwrite");
      tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);
      const store=tx.objectStore("documents");
      const req=store.getAll();
      req.onsuccess=()=>{
        const prior=req.result.find(r=>r.namespace==="conversations" && r.record.mode==="readOnly" && r.record.messages.length===2);
        if(!prior)return rej(Error("Missing read-only test thread"));
        prior.record.mode="workspace";
        const reply=prior.record.messages[1];
        reply.tools=[]; reply.content='前言\n\n{"action":"tool","tool":"reactio_draw","arguments":{"smiles":"CC"}}';
        reply.issue="模型的工具调用格式无法识别，未执行。请重试或更换模型。";
        store.put(prior);
      };
    });db.close();
  });
  await win.loadFile(join(target,"dist","index.html"));
  await wait(()=>run(()=>document.querySelector(".conversation-messages")?.innerText.includes("重新绘制")),"legacy retry");
  assert(!await run(()=>document.querySelector(".conversation-messages").innerText.includes("reactio_draw")));
  await run(()=>[...document.querySelectorAll(".conversation-messages button")].find(b=>b.textContent==="重新绘制").click());
  await done(2);
  await has(".reactio-chat-card img");
  const recovered=await data();
  assert.equal(recovered.drawings.length,5);
  assert(recovered.drawings.filter(d=>d.title==="苯炔").every(d=>d.atoms===6 && d.orders.includes(3)));
  console.log("PASS legacy failed conversation retry from original user question, without replaying rejected model output");
}
