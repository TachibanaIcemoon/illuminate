import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";

// Metadata-only stress case. No PDF or personal data is needed to check the list.
export async function readingScale({run,has,click,snapshot,choose,byText,fresh,send,done,wait,input,win,reload,mock}){
  const count=1200;
  const calls=[];
  mock("ai:generate",async()=>{calls.push(true);throw Error("Local UI only");});
  await run(async n=>{
    const api=window.illuminate.library;
    const db=await api.load();
    const folders=Array.from({length:6},(_,i)=>({id:crypto.randomUUID(),
      name:"虚拟资料夹 "+(i+1)+(i===0?" · 测试非常长的中英文文件夹名称与界面自适应显示":"")}));
    const papers=Array.from({length:n},(_,i)=>{
      const id=crypto.randomUUID();
      const title="Sample "+(n-i)+" · "+(i%4===0?"Adsorption and charge transfer at the solid–liquid interface ":
        "偏压条件如何影响界面电荷转移 · ")+(i%9===0?"ExtremelyLongUnbrokenScientificTerm".repeat(9):"");
      return {id,title,filename:id+".pdf",folderID:folders[i%6].id,pageCount:200,addedAt:701000000-i,
        doi:"10.9999/series/"+(i+1),year:2026-i%8,authors:["A. Analyst","B. Researcher"],lastPage:0,
        isFavorite:i%6===2,tags:["界面与吸附",i%9===0?"很长的标签".repeat(9):"电荷转移"],
        notes:"isolated notes ".repeat(20),messages:[],reports:{},bookmarks:[]};
    });
    await api.save({...db,papers,folders});
  },count);
  await reload();await fresh();
  await click(".home-library");await has(".rr-paper-table tbody tr");
  const size=()=>run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length);
  assert.equal(await size(),60);
  await click(".rr-more");assert.equal(await size(),120);
  await click('[aria-label="全选筛选结果"]');
  await wait(()=>run(()=>document.querySelector(".rr-review-selection")?.innerText.includes("1200")),"full metadata selection");
  const layout=async()=>{
    const issues=await run(()=>{
      const check=[".reading-room",".rr-catalog",".rr-collection",".rr-head",".rr-actions",".rr-tools",".rr-shelf-scroll",".rr-paper-table"];
      const problems=[];
      for(const selector of check){
        const el=document.querySelector(selector);
        if(!el||!el.checkVisibility())continue;
        const box=el.getBoundingClientRect();
        const table=selector===".rr-paper-table";
        if(table){
          const parent=el.parentElement;
          if(getComputedStyle(parent).overflowY!=="auto"||parent.clientHeight<100)problems.push(["missing vertical scroll",parent.clientHeight]);
        }
        if(box.left< -1||box.right>innerWidth+1||(!table&&box.bottom>innerHeight+1)||el.scrollWidth>el.clientWidth+2)
          problems.push([selector,box.left,box.right,box.bottom,el.scrollWidth,el.clientWidth,innerWidth,innerHeight]);
      }
      const active=[...document.querySelectorAll('.rr-actions button')].filter(b=>b.checkVisibility());
      for(let i=1;i<active.length;i++){
        const a=active[i-1].getBoundingClientRect(),b=active[i].getBoundingClientRect();
        if(Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1&&Math.min(a.right,b.right)>Math.max(a.left,b.left)+1)
          problems.push(["overlapping actions",active[i-1].textContent,active[i].textContent]);
      }
      return problems;
    });
    assert.deepEqual(issues,[]);
  };
  const original=win.webContents.getZoomFactor();
  try{
    for(const zoom of [1,1.25,1.5]){
      win.webContents.setZoomFactor(zoom);await delay(240);
      await snapshot("many-"+zoom,1150,784,zoom===1.25?"dark":"light");
      await layout();
    }
    await input('[aria-label="筛选本地文献"]',"series/631");
    assert.equal(await size(),1);
    assert.match(await run(()=>document.querySelector(".rr-actions").innerText),/1199 篇筛选外文献/);
    await snapshot("filtered-scale",1110,730);
    assert(await run(()=>document.querySelector(".rr-catalog-commands").getBoundingClientRect().right>innerWidth*.87),"reading commands remain right-aligned");
    await layout();
    await click(".rr-hidden-count");
    assert.equal(await size(),60);
    await byText(".rr-selection-head button","返回筛选");
    await byText(".rr-actions button","清空");
    await click('[aria-label="全选筛选结果"]');
    await byText(".rr-actions button","标记");await byText(".rr-batch button","已读");
    await has(".rr-done");
    const ids=await run(async()=> (await window.illuminate.library.load()).papers.filter(p=>p.readingState==="done").map(p=>p.doi));
    assert.deepEqual(ids,["10.9999/series/631"]);
    await click('[aria-label="关闭文献工作台"]');
  }finally{win.webContents.setZoomFactor(original);}
  await choose('.local-permission select',"readOnly");
  await send("打开我的文献库");await done(1);await has(".reading-room[open]");
  await click('[aria-label="全选筛选结果"]');
  assert.equal(await run(()=>!!document.querySelector('.rr-window-actions [aria-label="导入 PDF"],.rr-paper-table button[data-star]:enabled')),false);
  assert(!await run(()=>/关联|移动|标记|智能分类/.test(document.querySelector(".rr-actions").innerText)));
  assert.deepEqual(calls,[]);
  await click('[aria-label="关闭文献工作台"]');
  await choose('.local-permission select',"workspace");
  await wait(()=>run(()=>document.querySelector(".local-permission select").value==="workspace"),"restored writable mode");
  await send("打开我的文献库");await done(2);await has(".reading-room[open]");
  if(await run(()=>!!document.querySelector(".rr-paper-table tbody input:checked")))await byText(".rr-actions button","清空");
  await input('[aria-label="筛选本地文献"]',"series/631");
  await click('[aria-label="全选筛选结果"]');
  await has(".rr-paper-table .rr-state[data-status=done]");
  mock("library:save",async()=>{throw new Error("Synthetic disk write failure");});
  await byText(".rr-actions button","标记");
  await byText(".rr-batch button","待读");
  await has(".rr-catalog .rr-error");
  assert.equal(await run(()=>document.querySelector(".rr-paper-table .rr-state").dataset.status),"done");
  assert.equal(await run(async()=> (await window.illuminate.library.load()).papers.find(p=>p.doi.endsWith("/631")).readingState),"done");
  console.log("PASS simulated failed persistence leaves original reading state both on screen and disk");
  console.log("PASS 1200 synthetic catalogue entries, progressive display, 100/125/150 percent zoom, exact bulk scope, one edited row and read-only controls");
}
