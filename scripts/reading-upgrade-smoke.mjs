// Spawn the previous app first and then the current one, both against an empty
// profile created by agent-dialog-smoke. No school, cloud, microphone or user files.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PDFDocument} from "pdf-lib";

export async function readingUpgrade(env){
  const {run,click,wait,has,send,done,mock,input,byText,directory,dialog,target,reload,snapshot}=env;
  const version=JSON.parse(await readFile(join(target,"package.json"),"utf8")).version;
  const current=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8")).version;
  const preparing=process.argv.includes("--upgrade-prepare");
  assert.equal(version,preparing?"0.21.2-alpha":current);
  const receipt=join(directory,"reading-upgrade.json");
  const requests=[];
  mock("ai:generate",async()=>{requests.push(true);throw Error("No AI calls permitted");});
  if(preparing){
    const names=["Reference A","Supplement B"];
    const files=[];
    for(const [index,name] of names.entries()){
      const doc=await PDFDocument.create();
      doc.setTitle(name);
      for(let n=1;n<=4;n++)doc.addPage([440,550]).drawText(name+" page "+n+" with synthetic entry "+(index+n),{x:20,y:460,size:12});
      const file=join(directory,"article-"+index+".pdf");
      files.push(file);await writeFile(file,await doc.save());
    }
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:files});
    const folder=randomUUID();
    const db=await run(async(names,folder)=>{
      const {library,settings}=window.illuminate;
      const papers=(await library.importPDFs()).imported;
      const state=await library.load();
      await settings.save({...state.preferences,voiceKey:"F9",blindReviewTerms:["PrivateTerm"],blindReviewMode:true});
      return papers.map((p,i)=>({id:p.id,title:names[i]+" PrivateTerm",folderID:folder,
        notes:"notes-"+i,bookmarks:[0,2],lastPage:i+1,isFavorite:i===0,
        doi:"10.9999/legacy-paper",authors:["Researcher"],journal:"Test Journal",year:2025,
        attachmentRole:i?"supplement":"main",...(i?{parentPaperId:papers[0].id}:{}),
        messages:[{id:crypto.randomUUID(),role:"user",content:"Question "+i}]}));
    },names,folder);
    assert.equal(db.length,2);
    const saved=await run(async(rows,id)=>{
      const api=window.illuminate.library;
      const state=await api.load();state.folders.push({id,name:"Legacy tests"});
      for(const row of rows)Object.assign(state.papers.find(p=>p.id===row.id),row);
      const result=await api.save(state);
      return {papers:result.papers,folders:result.folders};
    },db,folder);
    const hashes=[];
    for(const p of saved.papers){
      const bytes=await run(async id=>Array.from(await window.illuminate.pdf.read(id)),p.id);
      hashes.push(createHash("sha256").update(Buffer.from(bytes)).digest("hex"));
    }
    await writeFile(receipt,JSON.stringify({...saved,hashes}),{flag:"wx"});
    assert.deepEqual(requests,[]);
    console.log("PASS v"+version+" isolated library with 2 PDFs, reading positions, DOI, folder, favourites, notes, messages, bookmarks and privacy preference");
    return;
  }
  const old=JSON.parse(await readFile(receipt,"utf8"));
  const check=async upgraded=>{
    const db=await run(()=>window.illuminate.library.load());
    assert.deepEqual(db.folders,old.folders);
    assert.equal(db.preferences.voiceKey,"F9");
    assert(db.preferences.blindReviewMode);
    assert.deepEqual(db.preferences.blindReviewTerms,["PrivateTerm"]);
    assert.equal(db.papers.length,2);
    for(const [i,record] of old.papers.entries()){
      const item=db.papers.find(p=>p.id===record.id);
      const {tags,readingState,...unchanged}=item;
      assert.deepEqual(unchanged,record);
      if(upgraded){assert.deepEqual(tags,["迁移核对"]);assert.equal(readingState,"done");}
      const bytes=await run(async id=>Array.from(await window.illuminate.pdf.read(id)),record.id);
      assert.equal(createHash("sha256").update(Buffer.from(bytes)).digest("hex"),old.hashes[i]);
    }
  };
  await check(false);
  await send("打开文献工作台");await done(1);
  await has(".reading-room[open] .rr-paper-title");
  const dom=await run(()=>document.querySelector(".rr-catalog").outerHTML);
  assert(!dom.includes("PrivateTerm"));assert.match(dom,/已脱敏/);
  await click('[aria-label="全选筛选结果"]');
  await byText('.rr-actions button',"标签");await input('[aria-label="批量标签"]',"迁移核对");
  await byText(".rr-batch button","应用到 2 篇");await has(".rr-done");
  await byText(".rr-actions button","标记");await byText(".rr-batch button","已读");await has(".rr-done");
  await snapshot("reading-upgrade");
  await click('[aria-label="关闭文献工作台"]');
  await reload();await check(true);
  await click('.sidebar-find [aria-label="搜索对话和工具"]');await has(".quick-find[open]");
  await byText(".quick-find nav button","文献");
  await input(".quick-find input","迁移核对");
  await wait(()=>run(()=>document.querySelectorAll('.quick-find [data-kind="文献"]').length===2),"reading status and tags after restart");
  assert(!await run(()=>document.querySelector(".quick-find").innerText.includes("PrivateTerm")));
  await click('.quick-find [aria-label="关闭搜索"]');
  assert.deepEqual(requests,[]);
  console.log("PASS v"+version+" reading migration, two unmodified PDF hashes, legacy metadata, app settings, labels and masked search across reload");
}
