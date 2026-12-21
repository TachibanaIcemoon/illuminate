// Isolated renderer and project database. No account, model or subscription is used.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export async function paperChecks({run,mock,has,click,done,fresh,wait,win,target,send}) {
  const folder=process.env.ILLUMINATE_PAPER_EVIDENCE;
  const shot=async (name,selector)=>{
    if(!folder)return;
    await pause(220);
    const box=await run(s=>{
      const {x,y,width,height}=document.querySelector(s).getBoundingClientRect();
      return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)};
    },selector);
    await writeFile(join(folder,name+".png"),(await win.webContents.capturePage(box)).toPNG());
  };
  const checkHeading = async (selector, name) => {
    const heading=selector+" > summary";
    await has(heading);
    await run(s=>document.querySelector(s).scrollIntoView({block:"center"}),selector);
    const check = async open => {
      await wait(()=>run((s,value)=>{
        const el=document.querySelector(s);
        const icon=el.querySelector(":scope > summary > svg:last-child");
        const turn=new DOMMatrixReadOnly(getComputedStyle(icon).transform);
        return el.open===value && Math.abs(turn.b-Number(value))<0.001;
      },selector,open),"disclosure angle "+name);
      const result=await run(s=>{
        const summary=document.querySelector(s+" > summary");
        const [books,arrow]=summary.querySelectorAll(":scope > svg");
        const title=summary.querySelector(".study-source-title");
        const hint=summary.querySelector("small");
        const rect=el=>el.getBoundingClientRect();
        const gap=(a,b)=>rect(b).left-rect(a).right;
        const center=el=>rect(el).top+rect(el).height/2;
        return {
          marker:getComputedStyle(summary).listStyleType,
          booksAligned:gap(books,title)>=6 && Math.abs(center(books)-center(arrow))<1 && Math.abs(center(books)-center(title))<1,
          spaced:gap(title,hint)>=6 || rect(hint).top>=rect(title).bottom,
          rightAligned:Math.abs(rect(arrow).right-rect(summary).right)<2,
          fits:summary.scrollWidth<=summary.clientWidth+1 && rect(hint).right<=rect(arrow).left-5,
        };
      },selector);
      assert.deepEqual(result,{marker:"none",booksAligned:true,spaced:true,rightAligned:true,fits:true});
    };
    await check(true);
    await shot(name+"-header",heading);
    await click(heading);await check(false);
    await run(s=>{
      const detail=document.querySelector(s);
      detail.style.inlineSize="224px";
      detail.querySelector(".study-source-count").textContent="10 篇";
    },selector);
    await check(false);
    await shot(name+"-narrow",heading);
    await run(s=>{
      const detail=document.querySelector(s);
      detail.style.removeProperty("inline-size");
      detail.querySelector(".study-source-count").textContent=detail.querySelectorAll(".study-paper").length+" 篇";
    },selector);
    await click(heading);await check(true);
    console.log("PASS "+name+" summary alignment, narrow wrapping and collapse/expand");
  };
  const records=[
    {id:"one",title:"Neural networks",year:2012,doi:"10.1016/s0893-6080(11)00319-4"},
    {id:"two",title:"Hybrid neural networks",year:1988,doi:"10.1016/0893-6080(88)90047-0"},
    {id:"three",title:"An Introduction to Convolutional Neural Networks",year:2015,doi:"10.48550/arxiv.1511.08458",pdfUrl:"https://arxiv.org/pdf/1511.08458"},
  ].map(r=>({...r,abstract:"",sources:["Crossref"],url:"https://doi.org/"+r.doi}));
  const stored=records.map(r=>({...r,verified:{doiVerified:true},journal:r.id==="three"?"arXiv":"Neural Networks"}));
  const modes=[],opened=[];
  mock("literature:search",async()=>({records:stored,sourcesUsed:["fixture"],warnings:[]}));
  mock("literature:open-article",async(_,target)=>{opened.push(target);});
  mock("research:search",async()=>[]);
  mock("ai:generate",async(_,system,messages)=>{
    if (system.includes("effectiveQuery")) return JSON.stringify({effectiveQuery:"neural networks"});
    const req=JSON.parse(messages[0].content);
    modes.push(req.mode);
    return JSON.stringify({
      summary:req.mode==="search"?"按检索主题整理了 3 条题录。":"已拟方案。",
      steps:["步骤一","步骤二","步骤三"],pending:["请确认检索范围。"],
      proposal:{baseline:"草案",controls:"对照",decision:"判断",readout:"检测"},
    });
  });
  const quiet=async()=>{
    assert(!await run(()=>!!document.querySelector('.study-card[data-kind="search"] :is(.study-proposal,.study-matrix,.study-pending,.study-plan,.study-conditions)')));
    assert(!await run(()=>/拟方案|拟定方案|需要你确认|请确认检索范围|补充实验条件/.test(document.querySelector('.study-card[data-kind="search"]').innerText)));
  };
  await send("你帮我找一下神经网络相关的文献");await done(1);
  await has('.study-card[data-kind="search"] .study-paper a');
  assert.deepEqual(modes,["search"]);await quiet();
  assert.equal(await run(()=>document.querySelectorAll(".paper-number input,.paper-queue,.paper-diagnosis").length),0);
  assert.equal(await run(()=>document.querySelectorAll(".study-paper a").length),3);
  await checkHeading('.study-card[data-kind="search"] .study-sources',"chat");
  await click(".study-paper a");
  assert.equal(opened.length,1);assert(opened[0].url.startsWith("https://doi.org/"));

  // Restore the kind of extra fields stored by a previous release.
  await run(async()=>{
    const db=await new Promise((resolve,reject)=>{const q=indexedDB.open("illuminate-workbench");
      q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
    await new Promise((resolve,reject)=>{
      const tx=db.transaction("documents","readwrite");
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
      const store=tx.objectStore("documents"),q=store.getAll();
      q.onsuccess=()=>{
        const row=q.result.find(r=>r.namespace==="conversations"&&r.record.messages[1]?.study?.kind==="search");
        if (!row) return reject(Error("Missing fixture"));
        const s=row.record.messages[1].study;
        if(s.pending.length || s.steps.length || s.proposal)return reject(Error("Unexpected study data persisted"));
        s.pending=["请确认检索范围。"];s.steps=["额外的流程"];s.proposal={baseline:"旧草案"};store.put(row);
      };
    });db.close();
  });
  await win.loadFile(join(target,"dist","index.html"));await done(1);
  await has(".study-paper a");await quiet();
  await click(".study-card .result-tile");await has(".research-result .study-paper a");
  await checkHeading(".research-result .study-sources","detail");
  await quiet();await click(".study-paper a");
  await run(()=>document.querySelector(".study-sources").scrollIntoView({block:"center"}));
  await shot("search",".study-sources");
  await click(".result-back");await done(1);
  await send("基于这些文献拟定实验方案");await done(2);
  await has('.study-card[data-kind="study"] .study-proposal');
  assert.deepEqual(modes,["search","study"]);
  console.log("PASS legacy record, detail panel and explicit follow-up switches to experiment design");

  // Return to simple paper retrieval even with an experiment in the same conversation.
  const before = opened.length;
  await send("我想找几篇用催化反应做研究的综述");await done(3);
  await has('.conversation-message:last-child .study-card[data-kind="search"] .study-sources');
  await send("只看最近五年");await done(4);
  await has('.conversation-message:last-child .study-card[data-kind="search"] .study-sources');
  assert.deepEqual(modes.slice(-2), ["search", "search"]);
  assert(!await run(()=>!!document.querySelector('.conversation-message:last-child :is(.journey-card,.study-proposal,.study-matrix,.study-pending,.study-plan,.screening-edit)')));
  assert.equal(opened.length,before);
  console.log("PASS review article request and search refinement after a study do not open a new experiment");
}
