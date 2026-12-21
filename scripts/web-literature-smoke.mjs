// Offline end-to-end test. All publication and university hosts are synthetic.
import assert from "node:assert/strict";
import {app} from "electron";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";

export async function webChecks({run,mock,wait,input,win,send,done,click,has,dialog}){
  const get=()=>run(()=>window.illuminate.literature.campusStatus());
  assert.equal((await get()).phase,"signed-out");
  assert.equal(await run(()=>Object.keys(window.illuminate.literature).some(k=>/enqueue|retryDownload|installOrUpdateCli|saveCampusAccount|installSchool/.test(k))),false);
  if(process.argv.includes("--account-reopen")){
    console.log("PASS restarting leaves the WebVPN signed out");return;
  }
  const path=process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
  const snap=async(name)=>{
    if(!path)return;await pause(450);
    await writeFile(join(path,name+".png"),(await win.webContents.capturePage()).toPNG());
  };
  const articles=Array.from({length:80},(_,i)=>({id:"qa-"+i,title:["Graph neural networks for data analysis","Learning on graphs with sparse observations","Message passing and graph representation learning","A survey of graph neural networks"][i]??"Graph neural networks · Example "+(i+1),
    doi:"10.9999/graph"+i,url:"https://journal.example.edu/article/"+i,year:2026-(i%4),authors:["A. Example","T. Sample"],journal:"Example Research",
    sources:["测试题录"],abstract:"Graph neural networks, a synthetic example for interface tests."}));
  const requests=[];
  mock("ai:generate",async(_,system,messages)=>{
    if(system.includes("effectiveQuery"))return JSON.stringify({effectiveQuery:"graph neural networks"});
    return JSON.stringify({summary:"以下文献涉及图神经网络及其应用。",findings:[]});
  });
  mock("literature:search",async(_,args)=>{
    requests.push(args);
    const records=articles.filter(p=>!args.exclude?.includes(p.doi)).slice(0,args.maxResults);
    return {records,warnings:[],sourcesUsed:["测试题录"],effectiveQuery:args.query};
  });
  const windows=[],menus=new Map(),visits=[],downloads=[];
  let partition;
  const issues=[];
  dialog.showMessageBox=async(_w,opts)=>{issues.push(opts.message);return {response:0};};
  app.on("browser-window-created",(_,child)=>{
    if(child===win)return;
    windows.push(child);
    const orig=child.setMenu.bind(child);
    child.setMenu=m=>{menus.set(child,m);return orig(m);};
  });
  app.on("session-created",ses=>{
    if(ses.isPersistent())return;
    ses.protocol.handle("https",async req=>{
      const u=new URL(req.url);
      if(u.hostname!=="library.school.test")return new Response("offline",{status:404});
      visits.push(u.pathname);
      partition=ses;
      const html=body=>new Response("<!doctype html><meta charset=utf-8>"+body,{headers:{"content-type":"text/html;charset=utf-8"}});
      if(u.pathname==="/")return html('<main><h2>学校资源门户</h2><div><input type="url"/><button onclick="location.href=\'/article?target=\'+encodeURIComponent(document.querySelector(\'input\').value)">立即跳转</button></div></main>');
      if(u.pathname==="/article")return html('<h1 id="paper">Paper website</h1><a id="save" href="/paper.pdf" download>Save PDF</a>');
      if(u.pathname==="/paper.pdf")return new Response("%PDF-1.4\n%%EOF",{headers:{"content-type":"application/pdf","content-disposition":"attachment; filename=example.pdf"}});
      return new Response("missing",{status:404});
    });
    ses.on("will-download",(event,item)=>{downloads.push({blocked:event.defaultPrevented,name:item.getFilename()});event.preventDefault();});
  });
  await send("帮我找一下图神经网络的文献");await done(1);
  assert.equal(requests[0].maxResults,12);
  assert.equal(await run(()=>document.querySelectorAll(".study-paper").length),12);
  await send("再找二十五篇");await done(2);
  assert.equal(requests[1].maxResults,25);
  assert.equal(await run(()=>document.querySelectorAll(".study-paper").length),37);
  assert.equal(await run(()=>new Set([...document.querySelectorAll(".study-paper a")].map(el=>el.href)).size),37);
  assert(!await run(()=>!!document.querySelector(".paper-queue,.study-plan,.study-proposal,.paper-diagnosis")));
  console.log("PASS natural chat · 12 plus 25 distinct papers, no automatic downloads or proposals");
  await run(()=>window.dispatchEvent(new CustomEvent("illuminate:literature-navigate",{detail:{tab:"search"}})));
  await has(".web-search");await snap("search");
  await input(".web-search > input","帮我查 18 篇图神经网络文献");
  await click(".web-search button[type=submit]");
  await has(".web-results h3 a");
  assert.equal(requests.at(-1).maxResults,18);
  assert.equal(await run(()=>document.querySelectorAll(".web-results li").length),18);
  await snap("results");
  await click(".web-vpn");await has(".campus-account-edit select");
  await snap("vpn");
  await run(()=>{const el=document.querySelector(".campus-account-edit select");el.value="custom";el.dispatchEvent(new Event("change",{bubbles:true}));});
  await input('.campus-account-edit input[type="url"]',"https://library.school.test/");
  await click(".vpn-buttons button:enabled");
  await wait(()=>partition&&windows.length>0&&menus.get(windows[0])&&!windows[0].webContents.isLoading(),"school login");
  const login=windows[0];
  assert.notEqual(partition,win.webContents.session);
  assert.equal(partition.isPersistent(),false);
  assert.equal(await login.webContents.executeJavaScript('typeof window.illuminate'),"undefined");
  await partition.cookies.set({url:"https://library.school.test/",name:"fixture",value:"ok",secure:true});
  const complete=menus.get(login).items.find(i=>i.label.includes("完成登录"));
  assert(complete);complete.click(complete,login,{});
  await has('.vpn-phase[data-ready="true"]');
  await click(".vpn-buttons .secondary-button");
  await has('.web-vpn[data-ready="true"]');
  await click(".web-results h3 a");
  await wait(()=>visits.includes("/article")||issues.length,"portal quick jump");
  assert.deepEqual(issues,[]);
  await wait(()=>windows.some(w=>!w.isDestroyed()&&!w.webContents.isLoading()&&w.webContents.getURL().includes("/article?")),"paper ready");
  const paper=windows.find(w=>!w.isDestroyed()&&w.webContents.getURL().includes("/article?"));
  assert(paper);
  assert.equal(paper.webContents.session,partition);
  assert.equal(new URL(paper.webContents.getURL()).searchParams.get("target"),articles[0].url);
  assert.equal(await paper.webContents.executeJavaScript('typeof window.illuminate'),"undefined");
  assert.equal(downloads.length,0);
  await paper.webContents.executeJavaScript('document.querySelector("#save").click()');
  await wait(()=>downloads.length,"manual save");
  assert.deepEqual(downloads,[{blocked:false,name:"example.pdf"}]);
  await click(".web-vpn");await has('.vpn-phase[data-ready="true"]');
  await click(".vpn-buttons .primary-button");
  await wait(async()=>(await get()).phase==="signed-out"&&paper.isDestroyed(),"log out and close paper");
  assert.deepEqual(await partition.cookies.get({name:"fixture"}),[]);
  console.log("PASS settings login, isolated portal, manual download prompt and logout clears cookies");
}
