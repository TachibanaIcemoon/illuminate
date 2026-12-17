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
  const attempts=[
    ["primary","No primary downloader for crossref"],
    ["direct_pdf_url","No pdf_url found in source metadata."],
    ["repositories","Not in PubMed Central."],
    ["unpaywall","No OA PDF URL found or email not configured."],
    ["publisher_api","ELSEVIER_API_KEY not configured."],
    ["entitled_access","Entitled access disabled by useEntitledAccess=false."],
    ["preprint","No DOI-linked arXiv preprint found."],
  ].map(([stage,message])=>({stage,status:"skipped",message}));
  const failed=records.slice(0,2).map(r=>({...r,recordId:r.id,taskId:r.id,createdAt:new Date().toISOString(),attempts,
    status:"failed",failureClass:"unknown",error:"Download with fallback error.",useEntitledAccess:false}));
  const queue=[],retries=[],modes=[];
  mock("literature:search",async()=>({records,sourcesUsed:["crossref"]}));
  mock("literature:verify-dois",async()=>({found:[],lookupFailed:[],notFound:[]}));
  mock("literature:list-records",async()=>stored);
  mock("literature:list-downloads",async()=>failed);
  mock("literature:enqueue-download",async(_,request)=>{
    queue.push(request);
    return request.items.map(i=>({...i,status:"queued",taskId:"added",createdAt:new Date().toISOString()}));
  });
  mock("literature:retry-download",async(_,taskId,entitled)=>{
    retries.push({taskId,entitled});
    const job={...failed.find(j=>j.taskId===taskId),useEntitledAccess:entitled,status:"queued"};
    win.webContents.send("literature:download-event",{type:"updated",task:job,tasks:[job,...failed.filter(j=>j.taskId!==taskId)]});
    return job;
  });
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
  await has('.study-card[data-kind="search"] .paper-diagnosis');
  assert.deepEqual(modes,["search"]);await quiet();
  assert.equal(queue.length,0);assert.equal(retries.length,0);
  await wait(()=>run(()=>document.querySelectorAll(".study-paper").length===3 &&
    [...document.querySelectorAll(".study-paper")].every(p=>p.innerText.includes("DOI 已核验"))),"verified records");
  assert.equal(await run(()=>document.querySelectorAll(".paper-diagnosis").length),2);
  await checkHeading('.study-card[data-kind="search"] .study-sources',"chat");
  assert.match(await run(()=>document.querySelector(".study-paper").innerText),/预印本/);
  await click('.paper-number input');await quiet();
  await click('.paper-queue button:enabled');
  assert.equal(queue[0].useEntitledAccess,false);
  assert.equal(queue[0].items.length,1);
  assert.equal(queue[0].items[0].doi,records[2].doi);
  await click(".paper-diagnosis summary");
  assert.match(await run(()=>document.querySelector(".paper-diagnosis").innerText),/未配置 Elsevier API Key/);
  assert.match(await run(()=>document.querySelector(".paper-diagnosis").innerText),/机构访问/);
  await click(".paper-queue label:last-of-type input");
  await click(".paper-state:has(.paper-diagnosis) button");
  assert.equal(retries[0].entitled,true);
  await wait(()=>run(()=>document.querySelectorAll(".paper-diagnosis").length===1),"retry event");
  console.log("PASS pure search, 3 rows, DOI refresh, skipped-source explanation, explicit institution retry and public-only default");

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
  await has(".paper-diagnosis");await quiet();
  await click(".study-card .result-tile");await has(".research-result .paper-diagnosis");
  await checkHeading(".research-result .study-sources","detail");
  await quiet();await click(".paper-diagnosis summary");
  await run(()=>document.querySelector(".study-sources").scrollIntoView({block:"center"}));
  await shot("search",".study-sources");
  await click(".result-back");await done(1);
  await send("基于这些文献拟定实验方案");await done(2);
  await has('.study-card[data-kind="study"] .study-proposal');
  assert.deepEqual(modes,["search","study"]);
  console.log("PASS legacy record, detail panel and explicit follow-up switches to experiment design");

  await fresh();
  const catalog=[
    ["10.36227/techrxiv.174889082.24174240/v1","SuperHyperGraph Neural Network and Dynamic SuperHyperGraph Neural Network"],
    ["10.32920/ryerson.14650011","Effects of Parameter Change on Neural Network and Deep Neural Network"],
    ["10.32920/ryerson.14650011.v1","Effects of Parameter Change on Neural Network and Deep Neural Network"],
    ["10.18637/jss.v046.i07","Neural Networks in R Using the Stuttgart Neural Network Simulator: RSNNS"],
    ["10.31274/cc-20240624-269","Automatic Seizure Detection based on a Convolutional Neural Network-Recurrent Neural Network Model"],
  ].map(([doi,title],index)=>({doi,title,id:"paper"+index,url:"https://doi.org/"+doi,sources:["crossref"],verified:{doiVerified:true}}));
  const missing=catalog.map((r,i)=>({...r,taskId:r.id,recordId:r.id,createdAt:new Date().toISOString(),status:"failed",
    useEntitledAccess:true,attempts:[
      {stage:"entitled_access",status:"skipped",message:"Entitled access backend unavailable."},
      ...(i===3 ? [{stage:"direct_pdf_url",status:"error",message:"provider returned an HTML challenge page"}] : []),
    ]}));
  mock("literature:search",async()=>({records:catalog,sourcesUsed:["crossref"]}));
  mock("literature:list-records",async()=>catalog);
  mock("literature:list-downloads",async()=>missing);
  const queuedBefore=queue.length;
  await send("/literature neural network");await done(1);
  await has(".paper-download-summary button");
  await wait(()=>run(()=>document.querySelectorAll(".paper-diagnosis").length===5),"five previous failures");
  const displayed=await run(()=>document.querySelector(".study-sources").innerText);
  assert.match(displayed,/订阅服务未就绪/);
  assert.match(displayed,/上次收到网页/);
  assert.match(displayed,/版本 v1/);
  assert.match(displayed,/重试公开全文 \(5\)/);
  assert.equal(queue.length,queuedBefore);
  await click(".study-card .result-tile");
  await has(".research-result .paper-download-summary button");
  await run(()=>document.querySelector(".research-result .study-sources").scrollIntoView({block:"start"}));
  await shot("retry",".research-result .study-sources");
  await click(".research-result .paper-download-summary button");
  await wait(()=>queue.length===queuedBefore+1,"public retry");
  const requested=queue.at(-1);
  assert.deepEqual(requested.items.map(i=>i.doi).sort(),catalog.map(i=>i.doi).sort());
  assert.equal(requested.useEntitledAccess,false);
  assert.equal(requested.useSciHub,false);
  win.webContents.send("literature:download-event",{type:"queue_snapshot",tasks:missing.map((job,i)=>i===0 ?
    {...job,useEntitledAccess:false,attempts:[{stage:"techrxiv",status:"error",code:"site_denied",message:"HTTP 403"}]} :
    {...job,status:"succeeded",pdfPath:"test-file-"+(i===2?1:i)+".pdf",attempts:[]})});
  await wait(()=>run(()=>document.querySelector(".paper-download-summary")?.innerText.includes("3 份 PDF")),"unique file count");
  const after=await run(()=>document.querySelector(".study-sources").innerText);
  assert.match(after,/HTTP 403/);
  assert.match(after,/共用同一份 PDF/);
  assert.match(after,/打开原文/);
  assert.doesNotMatch(after,/上次已勾选机构访问/);
  await shot("result",".research-result .study-sources");
  console.log("PASS public batch retry, one unavailable institution notice, matching PDF paths and HTTP 403 action");

  await click(".result-back");
  await fresh();
  const rs={id:"preprint",doi:"10.21203/rs.3.rs-123456/v2",title:"Density functional theory",
    sources:["crossref"],verified:{doiVerified:true}};
  const legacy={...rs,taskId:"old-preprint",recordId:rs.id,createdAt:new Date().toISOString(),
    status:"failed",failureClass:"unsupported",useEntitledAccess:true,attempts:[
      {stage:"entitled_access",status:"skipped",message:"Entitled access backend unavailable."},
      {stage:"openalex-oa",status:"error",code:"unsupported_link",message:"unsupported source"},
    ]};
  mock("literature:search",async()=>({records:[rs],sourcesUsed:["crossref"]}));
  mock("literature:list-records",async()=>[rs]);
  mock("literature:list-downloads",async()=>[legacy]);
  const prior=queue.length;
  await send("/literature density functional theory");await done(1);
  await has(".study-card .paper-state button");
  const copy=await run(()=>document.querySelector(".study-sources").innerText);
  assert.match(copy,/Research Square 预印本 v2/);
  assert.match(copy,/下载 v2 PDF/);
  assert.doesNotMatch(copy,/订阅服务未就绪/);
  assert.equal(queue.length,prior);
  await click(".study-card .paper-state button");
  await wait(()=>queue.length===prior+1,"preprint request");
  const retry=queue.at(-1);
  assert.equal(retry.items.length,1);
  assert.equal(retry.items[0].doi,rs.doi);
  assert.equal(retry.useEntitledAccess,false);
  assert.equal(retry.useSciHub,false);
  console.log("PASS legacy Research Square retry preserves version and requests public access only");
}
