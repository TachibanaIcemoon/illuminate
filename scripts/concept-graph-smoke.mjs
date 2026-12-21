// Chromium, the real graph renderer and a disposable three-paper library. No network.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import {readFile,writeFile} from "node:fs/promises";
import {PDFDocument} from "pdf-lib";

export async function graphChecks({run,win,has,wait,snapshot,send,input,click,fresh,byText,choose,reload,directory,dialog}){
  const clusters = [
    ["质子转移","氢键网络","酸碱平衡","水合结构","自由能面","质子缺陷","增强采样","溶剂重排","过渡态","酸度常数"],
    ["电极界面","双电层","表面电荷","溶剂化","电势分布","表面偶极","吸附自由能","电场响应","界面水","电荷屏蔽"],
    ["反应路径","密度泛函理论","键级分析","构象搜索","势能面","零点能","配位环境","几何优化","计算化学"]
  ];
  const links = [ [[0,1],[0,2],[0,3],[0,4],[1,5],[4,6]], [[0,1],[0,2],[0,3],[1,4]], [[0,1],[0,2]] ];
  const paths=[];
  for (let i=0;i<clusters.length;i++){
    const d=await PDFDocument.create();
    d.setTitle("Synthetic article "+(i+1));
    d.addPage().drawText("Concept Graph QA "+i);
    const path=join(directory,"chapter-"+i+".pdf");
    await writeFile(path,await d.save());paths.push(path);
  }
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});
  const count=await run(async(groups,pairs)=>{
    const lib=window.illuminate.library;
    const imported=await lib.importPDFs();
    const db=await lib.load();
    const titles=["水溶液中的质子转移与氢键网络","电极表面的双电层与溶剂化","计算化学中的反应路径与构象分析"];
    db.papers.forEach((p,i)=>{
      p.title=titles[i];
      p.analysis={model:"fixture",createdAt:Date.now(),sourceTruncated:false,summary:"演示",
        concepts:groups[i].map((name,index)=>({
          name,definition:name+" · 合成演示记录，用于验证知识图谱的探索与原文定位。",
          related_concepts:pairs[i].filter(([n])=>index===n).map(([,k])=>groups[i][k])
        }))};
    });
    await lib.save(db);
    return imported.imported.length;
  },clusters,links);
  assert.equal(count,3);
  await reload();await fresh();await send("打开知识网络");
  await has(".citation-workspace");
  await delay(1200);
  const measure = () => run(()=>{
    const view=document.querySelector("[data-graph-canvas]");
    const root=document.querySelector(".citation-workspace");
    const labels=[...root.querySelectorAll("[data-graph-label]")];
    return {canvas:view?.dataset.graphCanvas,n:view?.dataset.nodeCount,e:view?.dataset.edgeCount,
      width:view?.clientWidth,height:view?.clientHeight,
      occupancy:view ? view.clientWidth*view.clientHeight/(root.clientWidth*root.clientHeight):0,
      labels:labels.length,overflow:root.scrollWidth-root.clientWidth,
      rendered:!!view?.querySelector("canvas,svg"),
      summary:!!root.querySelector(".knowledge-analysis-panel"),
      selector:!!root.querySelector(".citation-folder-selector")};
  });
  const hit=async selector=>assert(await run(q=>{
    const el=document.querySelector(q);
    if(!el)return false;
    const rect=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
  },selector),"occluded control "+selector);
  const exportPng=async mode=>{
    const file=join(directory,mode+".png");
    let state="";
    win.webContents.session.once("will-download",(_event,item)=>{
      item.setSavePath(file);
      item.once("done",(_e,result)=>{state=result;});
    });
    await click('[aria-label="导出 PNG"]');
    await wait(()=>!!state,"PNG saved");
    assert.equal(state,"completed");
    const bytes=await readFile(file);
    assert.equal(bytes.subarray(1,4).toString(),"PNG");
    const v=await measure();
    assert.equal(bytes.readUInt32BE(16),v.width);
    assert.equal(bytes.readUInt32BE(20),v.height);
    console.log("PASS "+mode+" PNG export",bytes.length,"bytes");
  };
  await snapshot("graph",1490,940);
  console.log("Graph measurements",JSON.stringify(await measure()));
  const initial=await measure();
  assert.equal(initial.n,"29");assert.equal(initial.e,"12");
  assert(initial.occupancy>.82 && !initial.selector && !initial.summary);
  assert(initial.rendered && initial.labels>=4);
  await hit('[data-graph-label="质子转移"]');
  await exportPng("3D");
  await click('[data-graph-label="质子转移"]');
  await has('[aria-label="关闭概念详情"]');
  await click('[aria-label="关闭概念详情"]');
  await click('[aria-label="重置视角"]');
  await delay(350);
  await snapshot("graph-dark",1490,940,"dark");
  await click(".citation-expand");
  await has(".citation-workspace:popover-open");
  await snapshot("fullscreen",1490,940,"dark");
  assert((await measure()).width>initial.width);
  await run(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));
  await wait(()=>run(()=>!document.querySelector(".citation-workspace:popover-open")),"exit focus");
  console.log("PASS window focus, Escape, clickable hub labels");
  await click('.citation-graph-controls button[aria-label="分析摘要"]');
  await has(".knowledge-analysis-grid");
  await snapshot("summary",1410,860);
  assert.equal((await measure()).n,"29");
  await hit(".knowledge-analysis-chip");await click(".knowledge-analysis-chip");
  await has('[aria-label="关闭概念详情"]');await has('[aria-label="概念来源"]');
  assert(!(await measure()).summary);
  await snapshot("focus",1410,860);
  await click('[aria-label="关闭概念详情"]');
  await click('.citation-graph-controls button:first-child');
  await has('.citation-folder-paper');
  await snapshot("papers",1390,850);
  await hit('.citation-folder-paper input');await click('.citation-folder-paper input');
  assert.equal(await run(()=>document.querySelectorAll(".citation-folder-paper input:checked").length),2);
  await click('.citation-folder-paper input');
  await click('[aria-label="关闭文献选择"]');
  await byText('[aria-label="知识网络视图"] button','2D');
  await has('[data-graph-canvas="2d"] svg[role="img"]');
  await snapshot("flat",1490,940);
  await exportPng("2D");
  await click('[aria-label="只看核心"]');
  await wait(async()=>+(await measure()).n<29,"core filter has effect for small graphs");
  await click('[aria-label="只看核心"]');
  await input('[aria-label="知识网络"] input[type=search]',"质子转移");
  await wait(async()=> (await measure()).n==="5","direct neighbours retained");
  await input('[aria-label="知识网络"] input[type=search]',"");
  await wait(async()=> (await measure()).n==="29","search reset");
  await choose('[aria-label="概念标签"]',"all");
  await click('[aria-label="放大"]');await click('[aria-label="重置视角"]');
  await choose('[aria-label="概念标签"]',"auto");
  await byText('[aria-label="知识网络视图"] button','3D');
  await snapshot("compact",1024,720);
  await click('.workspace-assistant-toggle[aria-expanded="false"]');
  await has('.workspace-assistant-toggle[aria-expanded="true"]');
  await snapshot("assistant",1216,790);
  await hit('[aria-label="概念标签"]');await hit('[aria-label="分析摘要"]');
  await click('.workspace-assistant-toggle[aria-expanded="true"]');
  // Also exercise a tightly constrained embedded host.
  await run(()=>{document.querySelector(".citation-workspace").style.width="420px";});
  await snapshot("narrow",1070,740);
  await hit('[aria-label="放大"]');await hit('[aria-label="导出 PNG"]');
  await hit('[aria-label="图谱外观"]');
  assert.equal((await measure()).overflow,0);
  await run(()=>{document.querySelector(".citation-workspace").style.removeProperty("width");});
  await delay(350);
  const compact=await measure();
  assert(compact.occupancy>.78 && compact.overflow===0);
  await click('.citation-graph-controls button:first-child');
  await byText('.citation-selector-summary__btns button',"清空选择");
  await has(".knowledge-workspace__empty");
  await click('[aria-label="关闭文献选择"]');
  await byText(".citation-primary-tabs button","引用关联分析");
  await has(".citation-tabs");await has(".citation-folder-selector");
  await byText(".citation-selector-summary__btns button","全选全部");
  await byText(".citation-primary-tabs button","概念知识图谱");
  await has('[data-graph-canvas="3d"]');
  assert.equal((await measure()).n,"29");
  console.log("PASS graph coverage, both drawers, concept detail, paper toggles, search, 2D/3D and narrow layout");
}
