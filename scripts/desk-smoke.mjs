import {createServer} from "node:http";
import { PDFDocument } from "pdf-lib";
// Real renderer, preload and IndexedDB. Only synthetic prompts reach the model fixture.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

export async function deskChecks({run,mock,has,click,done,fresh,wait,win,input,send,directory,dialog}){
  const logs=[];
  const shot=async name=>{
    const output=process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if(output){await delay(350);await writeFile(join(output,name+".png"),(await win.webContents.capturePage()).toPNG());}
  };
  const button=async text=>{
    await wait(()=>run(label=>{
      const el=[...document.querySelectorAll("dialog[open] button:enabled")].find(b=>b.innerText.trim()===label);
      if(!el)return false;el.click();return true;
    },text),text);
    await delay(100);
  };
  const close=()=>click('[aria-label="关闭任务中心"]');
  const opened=()=>has(".desk-panel[open]");
  await scopeChecks(run,wait);
  mock("ai:cancel",()=>{});
  mock("ai:generate",async(_,system,messages,max,progress,format,scope,meter)=>{
    logs.push({system,messages,scope});
    if(system.includes("文献证据摘录员")){
      const evidence=JSON.parse(messages[0].content);
      const quote="The experimental mixture was tested at 42 C with a yield of 78%.";
      assert.ok(evidence.pages.some(p=>p.page===2&&p.text.includes(quote)));
      return JSON.stringify({rows:[{page:2,quote,"产率":"78%","温度":"42 C","催化剂":"fabricated"},{page:1,quote,"产率":"78%"}]});
    }
    const text=system.includes("分成有序")?JSON.stringify({steps:[{action:"project",text:"QA17"},{action:"analyze",text:"核实"},{action:"report",text:"归纳"}]}):
      system.includes("意图路由")?JSON.stringify({kind:"answer"}):"合成验证完成";
    if(scope&&system.includes("本阶段"))await delay(450);
    return meter?{text,usage:{input:80,output:20,estimated:false}}:text;
  });
  await fresh();await shot("home");
  await send("记住：本项目目标是分析 QA17");await done(1);
  assert.equal(logs.length,0);
  await click(".desk-launch");await button("项目记忆");
  await has(".desk-memory");await button("置顶");await button("编辑");
  await input('[aria-label="记忆内容"]',"本项目目标是分析 QA17 和 QA18");
  await button("保存修改");await shot("memory");await close();
  await send("在后台核对 QA17 的记录并整理摘要");await done(2);await opened();
  assert.equal(logs.length,0);
  await button("AI 规划");await has('[aria-label="第 3 步内容"]');
  await wait(()=>run(()=>document.querySelector('[aria-label="第 3 步内容"]')?.value==="归纳"),"AI plan");
  assert.equal(logs.length,1);
  await input('[aria-label="第 3 步内容"]',"归纳并列出缺失项");await shot("plan");
  await button("确认并执行 3 步");
  await wait(()=>logs.length===2,"model started");
  await button("暂停");await has('[data-state="paused"]');
  await delay(620);await button("确认继续");await close();
  await wait(()=>run(()=>document.querySelector(".desk-alert")?.innerText.includes("已完成")),"task done");
  assert.ok(logs.at(-1).messages[0].content.includes("QA18"));
  assert.ok(logs.every(l=>l.scope.startsWith("desk-")));
  await click(".desk-alert button");await has('[data-state="complete"]');await shot("done");
  await button("带结果继续对话");await done(1);
  await click('[aria-label="管理对话上下文"]');await button("清空上下文");
  await send("你好，简短回复即可");await done(2);await has(".desk-boundary");
  assert(!JSON.stringify(logs.at(-1)).includes("归纳并列出缺失项"));
  await click('.conversation-message:last-child [aria-label="从这里分支"]');await done(2);
  await wait(()=>run(()=>document.querySelector(".conversation-header h2")?.innerText.startsWith("分支")),"branch");
  await click('.conversation-message[data-role=user]:nth-last-child(2) [aria-label="编辑提问"]');
  await wait(()=>run(()=>document.querySelector(".conversation-composer textarea").value.includes("简短回复")),"edit branch");
  await click(".desk-launch");await button("资料与文献");
  await input('[aria-label="项目检索关键词"]',"QA17");await button("检索");await has(".desk-sources b");await shot("sources");
  await button("用量与操作");
  assert.match(await run(()=>document.querySelector("dialog[open] .desk-body").innerText),/输入 [1-9]/);
  await close();
  const paths=[];
  for(const id of ["AlphaQA","BetaQA"]){
    const pdf=await PDFDocument.create();pdf.setTitle(id);
    pdf.addPage().drawText("Synthetic document for automated reader checks, no user data.",{x:25,y:500,size:12});
    pdf.addPage().drawText("The experimental mixture was tested at 42 C with a yield of 78%.",{x:25,y:500,size:12});
    const path=join(directory,id+".pdf");await writeFile(path,await pdf.save());paths.push(path);
  }
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});
  const ids=await run(async()=> (await window.illuminate.library.importPDFs()).imported.map(p=>p.id));
  assert.equal(ids.length,2);
  win.reload();await delay(500);await has(".desk-launch");await click(".desk-launch");
  await has(".desk-job");await button("项目记忆");await has(".desk-memory");
  assert.match(await run(()=>document.querySelector(".desk-memory").innerText),/QA18/);
  await close();
  console.log("PASS project memory, editable planning, approval, pause/resume, result chat, context reset, fork, search and reload");
  for(const id of ids){
    await fresh();
    await click('.conversation-composer [aria-label="项目与资料"]');
    await has('select[aria-label="绑定研究来源"] option[value="paper:'+id+'"]');
    await run(id=>{
      const e=document.querySelector('select[aria-label="绑定研究来源"]');
      e.value="paper:"+id;e.dispatchEvent(new Event("change",{bubbles:true}));
    },id);
    await delay(130);await send("记住：核对文献 "+id.slice(0,6));await done(1);
  }
  await click(".desk-launch");await button("资料与文献");
  await click(".desk-body details summary");await button("全选");
  await button("生成条件对照计划");await button("确认并执行 1 步");
  await has(".desk-table tbody tr:nth-child(2)");await has('[data-state="complete"]');
  assert.equal(await run(()=>document.querySelectorAll(".desk-table tbody tr").length),2);
  assert.doesNotMatch(await run(()=>document.querySelector(".desk-table tbody").innerText),/fabricated/);
  await shot("evidence");
  await button("核对并导出 Excel");await has(".reading-room[open] .rr-data-table");
  assert.equal(await run(()=>document.querySelectorAll(".rr-data-table tbody tr").length),2);
  assert(!await run(()=>document.querySelector(".rr-data-table").innerText.includes("fabricated")));
  await click('[aria-label="关闭文献工作台"]');
  await click(".desk-launch");
  await has(".desk-job");
  await click(".desk-job");await has(".desk-table td button");
  await click(".desk-table td button");
  await wait(()=>run(()=>document.querySelector('input[aria-label="当前页码"]')?.value==="2"),"cited PDF page");
  console.log("PASS two real fixture PDFs imported through IPC, quote validation and jump to cited page");

}


async function scopeChecks(run,wait){
  const pending=[];
  const server=createServer((req,res)=>{
    let data="";
    req.on("data",d=>{data+=d;});
    req.on("end",()=>pending.push({body:JSON.parse(data),res}));
  });
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  try{
    const result=run(async port=>{
      const {settings,library,ai}=window.illuminate;
      const {preferences}=await library.load();
      const endpoint="http://127.0.0.1:"+port+"/v1";
      const saved=await settings.save({...preferences,provider:"ollama",configurations:{
        ...preferences.configurations,ollama:{model:"local-test",baseURL:endpoint}
      }});
      if(saved.preferences.configurations.ollama.baseURL!==endpoint)throw Error("Test endpoint unavailable");
      try{
        const call=async(name,scope)=>{
          let tokens;
          const text=await ai.generate("local testing",[{role:"user",content:name}],50,undefined,undefined,scope,u=>{tokens=u;});
          return {text,tokens};
        };
        const a="desk-"+crypto.randomUUID(),b="desk-"+crypto.randomUUID();
        window.cancelDeskFixture=()=>ai.cancel(a);
        return await Promise.all([call("stop",a).catch(()=>"stopped"),call("other",b),call("foreground")]);
      }finally{delete window.cancelDeskFixture;await settings.save(preferences);}
    },server.address().port);
    await wait(()=>pending.length===3,"two background scopes and one foreground in parallel");
    await run(()=>window.cancelDeskFixture());
    for(const {body,res} of pending){
      const text=body.messages.at(-1).content;
      if(text==="stop")continue;
      res.writeHead(200,{"content-type":"application/json"});
      res.end(JSON.stringify({choices:[{message:{content:text},finish_reason:"stop"}],usage:{prompt_tokens:12,completion_tokens:7}}));
    }
    const tokens={input:12,output:7,estimated:false};
    assert.deepEqual(await result,["stopped",{text:"other",tokens},{text:"foreground",tokens}]);
    console.log("PASS real preload and main IPC, loopback AI usage and independent parallel cancellation");
  }finally{server.closeAllConnections();server.close();}
}
