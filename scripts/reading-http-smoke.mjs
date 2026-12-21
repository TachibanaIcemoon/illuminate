import assert from "node:assert/strict";
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import {seedReadingLibrary,measured} from "./reading-room-smoke.mjs";

// Exercise the production preload, scope, prompt serialization, main process
// transport, status handling and cancellation with no real key or provider.
export async function readingHttp(env){
  const {run,click,byText,input,has,wait,snapshot}=env;
  const ids=await seedReadingLibrary(env);
  const requests=[];
  let stopped=false;
  const server=createServer((req,res)=>{
    let bytes="";
    req.on("data",d=>{bytes+=d;});
    req.on("end",()=>{
      const envelope=JSON.parse(bytes);
      const payload=JSON.parse(envelope.messages.at(-1).content);
      requests.push({payload,url:req.url,auth:!!req.headers.authorization,model:envelope.model,raw:bytes});
      const send=text=>{
        res.writeHead(200,{"content-type":"application/json"});
        res.end(JSON.stringify({choices:[{message:{role:"assistant",content:text},finish_reason:"stop"}]}));
      };
      if(payload.query){
        if(payload.query==="pending"){
          res.on("close",()=>{stopped=true;});
          return;
        }
        send(JSON.stringify({terms:["photocatalysis"]}));
        return;
      }
      if(requests.length===2){
        res.writeHead(429,{"content-type":"application/json"});
        res.end(JSON.stringify({error:{message:"Rate limit test. Do not echo fixture: RATE_PRIVATE_DETAILS"}}));return;
      }
      const index=measured.findIndex(line=>payload.sources?.some(s=>s.text.includes(line)));
      const src=payload.sources?.find(s=>s.text.includes(measured[index]));
      if(index<0||!src){send('{"rows":[]}');return;}
      const values=[{"时间":"2 h","产率":"82%"},{"时间":"3 h","产率":"68%"}][index];
      const row={id:src.id,page:2,quote:measured[index],values};
      send(JSON.stringify({rows:[row]}));
    });
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  try{
    await run(async port=>{
      const {settings,library}=window.illuminate;
      const {preferences}=await library.load();
      await settings.save({...preferences,provider:"ollama",configurations:{
        ...preferences.configurations,ollama:{model:"synthetic-model",baseURL:"http://127.0.0.1:"+port+"/v1"}
      }});
    },server.address().port);
    await click(".paper-manage-open");await has(".reading-room[open]");
    for(const id of ids.slice(0,2))await click('.rr-paper-table tr[data-paper="'+id+'"] input[type=checkbox]');
    await byText(".rr-actions button","数据对照");await has(".rr-plan-actions");
    assert.match(await run(()=>document.querySelector(".rr-cost").textContent),/synthetic-model/);
    await input('[aria-label="提取重点"]',"只读催化剂和产率。contact@example.org");
    assert.equal(requests.length,0);
    await click(".rr-plan-actions .rr-primary");
    await has(".rr-data-table");
    await wait(()=>run(()=>document.querySelector(".rr-result-bar")?.textContent.includes("继续未完成")&&!document.querySelector(".rr-working")),"stopped after rate limit");
    assert.equal(requests.length,2);
    assert.match(await run(()=>document.querySelector(".rr-data-table").textContent),/82%/);
    assert(!await run(()=>document.querySelector(".rr-results").innerText.includes("RATE_PRIVATE_DETAILS")));
    await snapshot("reading-resume",1320,830);
    await byText(".rr-result-bar button","继续未完成 · 1 篇");
    await wait(()=>run(()=>document.querySelector(".rr-data-table").textContent.includes("68%")),"resumed interrupted paper");
    assert.equal(requests.length,3);
    assert.deepEqual(requests[1].payload,requests[2].payload);
    assert(!requests[0].raw.includes(measured[1]));
    assert(!requests[1].raw.includes(measured[0]));
    assert(requests.every(r=>r.model==="synthetic-model"&&r.url==="/v1/chat/completions"&&!r.auth));
    assert(requests.every(r=>!r.raw.includes("UNSELECTED")&&!r.raw.includes("contact@example.org")&&!r.raw.includes("article-1.pdf")));
    console.log("PASS real loopback HTTP through renderer and main process, scoped papers, redacted email, HTTP 429 handling, retry only failed document");
    await byText(".rr-tabs button","文献管理");await click(".rr-smart-toggle");
    await input('[aria-label="筛选本地文献"]',"pending");
    await byText(".rr-local-smart button","AI 扩词");
    await wait(()=>requests.length===4,"in-flight query");
    await byText(".rr-local-smart button","停止扩词");
    await wait(()=>stopped,"real TCP cancellation without touching other jobs");
    await input('[aria-label="筛选本地文献"]',"光催化");
    await byText(".rr-local-smart button","AI 扩词");
    await wait(()=>run(()=>document.querySelector(".rr-local-smart").textContent.includes("photocatalysis")),"recovered");
    await delay(180);
    assert.deepEqual(requests.slice(3).map(r=>r.payload),[{query:"pending"},{query:"光催化"}]);
    console.log("PASS request cancellation closes pending connection, subsequent expansion works with only the typed query");
  }finally{server.closeAllConnections();server.close();}
}
