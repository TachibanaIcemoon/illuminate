import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";

// Two independent Electron processes share only this suite's temporary profile.
// PDF.js extraction and the graph execute normally. The model and file chooser are fixtures.
export async function contextChecks({run,click,has,wait,win,mock,done,fresh,send,dialog,directory}) {
  const restart=process.argv.includes("--account-reopen");
  const shot=async name=>{
    if(!process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR)return;
    await pause(500);
    await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,name+".png"),(await win.webContents.capturePage()).toPNG());
  };
  const button=async(root,name)=>{
    await wait(()=>run((root,name)=>{
      const b=[...document.querySelectorAll(root+" button:enabled")].find(el=>el.textContent.includes(name));
      b?.click();
      return !!b;
    },root,name),name);
    await pause(150);
  };
  const inspect=()=>run(async()=>{
    const get=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    const db=await get(indexedDB.open("illuminate-workbench"));
    try{
      const rows=await get(db.transaction("documents").objectStore("documents").getAll());
      const records=rows.filter(r=>r.namespace==="conversations").map(r=>r.record);
      const tools=records.flatMap(t=>t.messages.flatMap(m=>m.tools??[]));
      const receipt=tools.find(t=>t.tool==="read_paper");
      return {length:receipt?.archive?.size,preview:receipt?.result?.length,
        restored:receipt?.archive instanceof Blob && (await receipt.archive.text()).includes("CHECKPOINT-842"),
        rows:records.length};
    }finally{db.close();}
  });
  let step=0,id="",requested=[],seen="";
  const tool=(tool,args)=>JSON.stringify({action:"tool",tool,arguments:args});
  mock("ai:cancel",async()=>{});
  mock("ai:generate",async(_,system,messages)=>{
    requested.push(system);
    if(system.includes("意图路由"))return JSON.stringify({kind:"answer"});
    assert(system.includes("用户当前请求："));
    seen=messages.map(m=>m.content).join("\n");
    if(!restart && step++===0)return tool("read_paper",{id});
    const result=messages.at(-1).content;
    if(result.startsWith("工具 read_paper 返回实际结果")){
      const ref=/ref=([a-z0-9-]+)/.exec(result)?.[1];
      assert.ok(ref);
      return tool("read_tool_result",{ref,page:10,query:"CHECKPOINT-842"});
    }
    if(result.startsWith("工具 read_tool_result 返回实际结果")){
      const receipt=JSON.parse(result.slice(result.indexOf("\n")+1));
      assert.equal(receipt.page,10);
      assert.match(receipt.excerpt,/CHECKPOINT-842/);
      return "第 10 页记录了样品 CHECKPOINT-842。下一步核对分组。";
    }
    return "已核对当前上下文。";
  });
  if(!restart) {
    const doc=await PDFDocument.create();
    doc.setTitle("Chromatography · validation");
    for(let n=1;n<=9;n++){
      const page=doc.addPage([640,800]);
      for(let k=0;k<48;k++)page.drawText(("Synthetic instrument calibration - sample "+n+"."+k+"; optical signal series 0.125. ").padEnd(86,"X"),{x:15,y:760-k*15,size:9});
    }
    doc.addPage().drawText("CHECKPOINT-842 is recorded on the last page. Signal 23.4, synthetic.",{x:15,y:640,size:10});
    const path=join(directory,"measurement.pdf");
    await writeFile(path,await doc.save());
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    id=await run(async()=> (await window.illuminate.library.importPDFs()).imported[0].id);
    await fresh();
    await send("记住：最高温度为 40 °C");await done(1);
    await send("记住：最高温度改为 52 °C");await done(2);
    assert.equal(requested.length,0);
    await click(".desk-launch");await button(".desk-top nav","项目记忆");
    await has(".memory-compare");
    await shot("context-memory");
    await button(".desk-memory","采用新值");
    await wait(()=>run(()=>!document.querySelector(".memory-compare")),"memory replacement");
    await click('[aria-label="关闭任务中心"]');
    await fresh();
    await send("/project 核对校准表的最后一页");await done(1);
    assert.match(seen,/最高温度改为 52/);
    assert.doesNotMatch(seen,/最高温度为 40/);
    await wait(async()=> (await inspect()).restored,"archive persisted");
    const stored=await inspect();
    assert.equal(stored.preview,36000);
    assert(stored.length>36000);
    await has(".context-receipt");
    await button(".context-receipt","展开原回执");
    await has('[aria-label="查找回执"]');
    await click('[aria-label="管理对话上下文"]');
    await has(".context-records");
    assert.match(await run(()=>document.querySelector(".desk-context[open]").innerText),/p\.10/);
    await shot("context-summary");
    await click('.desk-context [aria-label="返回对话"]');
    await button(".desk-message-row","原文第 10 页");
    await wait(()=>run(()=>document.querySelector('input[aria-label="当前页码"]')?.value==="10"),"open page 10");
    // Simulate a months-old discussion, without issuing artificial model calls to populate it.
    await run(async()=>{
      const get=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      const db=await get(indexedDB.open("illuminate-workbench"));
      try {
        const tx=db.transaction("documents","readwrite");
        const table=tx.objectStore("documents");
        const source=(await get(table.getAll())).find(r=>r.namespace==="conversations"&&
          r.record.messages.some(m=>m.tools?.some(tool=>tool.tool==="read_paper")));
        const messages=Array.from({length:100},(_,i)=>({
          id:crypto.randomUUID(),role:i%2?"assistant":"user",state:"complete",createdAt:Date.now()-5000+i,
          content:i===0?"本项目目标是核对 HPLC 样本 CONTROL-716":i===2?"仅本次内容 EXCLUDED_48":
            i===3?"EXCLUDED_48 的回复":"整理色谱分组 "+i+" 对应的仪器参数。".repeat(90),
        }));
        source.record.messages.unshift(...messages);
        await get(table.put(source));
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
      }finally{db.close();}
    });
    console.log("PASS changed project limit, PDF.js page 10 after 36k, archived receipt, source navigation",stored);
    return;
  }
  assert.equal(requested.length,0);
  assert((await inspect()).restored);
  await fresh();
  await send("接续上次对话");await done(1);
  assert.equal(requested.length,0);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/已接续上次/);
  await send("/project 简要复述上次的结论");await done(2);
  assert.match(seen,/CHECKPOINT-842/);
  assert.match(seen,/p\.10/);
  assert.match(seen,/CONTROL-716/);
  assert.doesNotMatch(seen,/EXCLUDED_48/);
  assert(seen.length<14000);
  assert.doesNotMatch(seen,/Synthetic instrument calibration/);
  await click('[aria-label="管理对话上下文"]');
  await has(".context-linked");
  await click(".context-linked summary");
  await shot("context-resume");
  await button(".desk-context","清空上下文");
  await send("/project 只根据当前提问回复");await done(3);
  assert.doesNotMatch(seen,/CHECKPOINT-842|接续上次对话|CONTROL-716/);
  assert.match(seen,/最高温度改为 52/);
  console.log("PASS process restart, no replay, local handoff, scoped model context, explicit clear and corrected memory");
}
