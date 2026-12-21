// Isolated Electron profile, blocked DNS, synthetic search and model responses only.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

export async function deepChecks({run,mock,has,click,input,wait,win,directory,fresh,send}){
  const folder=process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
  const snap=async name=>{
    if(!folder)return;
    await delay(450);
    await writeFile(join(folder,"deep-"+name+".png"),(await win.webContents.capturePage()).toPNG());
  };
  const topic="小样本学习中，图神经网络的优势能否跨数据集复现？";
  const fixture=[
    ["Benchmarking graph neural networks under limited supervision","The observed advantage depends on the original split and weakens on a second dataset."],
    ["Graph representation learning · Independent evaluation","Independent tests found that a simple baseline performed as well under distribution shift."],
    ["A replication study of graph classification benchmarks","Repeated splits reduce the apparent performance gap across the three evaluated datasets."],
    ["Data splitting and reproducibility in graph learning","Data leakage can inflate measured accuracy and should be excluded before comparison."],
  ];
  let model=0,queries=0,hold=true;
  const pending=new Map();
  mock("ai:generate",async(_,system,messages,_max,_id,format,scope)=>{
    assert.match(scope,/^desk-/);assert.equal(format,"json");
    model++;
    const args=JSON.parse(messages[0].content);
    assert.equal(args.topic,topic);
    if(args.task==="deep.plan")return JSON.stringify({leads:[
      {question:"模型在小样本上的优势有多大？",query:"graph learning limited supervision",channel:"papers"},
      {question:"数据集变化会影响评估吗？",query:"graph classification evaluation",channel:"web"}]});
    if(args.task==="deep.review")return JSON.stringify({findings:args.evidence.map(({id,text})=>({source:id,quote:text,
      claim:["模型收益随划分方式改变。","独立评估发现简单基线也有相近表现。","重复划分时差异缩小。","应排查数据泄漏。"][id-1],
      stance:id===2?"conflict":"support"})),gaps:args.last?[]:["初步结果不能排除数据划分造成的偏差。"],
      next:[{question:"独立团队复现了哪些结果？",query:"replication graph classification",channel:"papers"},
        {question:"测试集泄漏是否影响结论？",query:"benchmark data leakage",channel:"web"}]});
    assert.equal(args.task,"deep.report");assert.equal(args.evidence.length,4);
    return JSON.stringify({sections:[
      {title:"跨数据集的优势并不稳定",text:"在这组示例资料中，模型的表现依赖数据划分。独立评估中，简单基线在分布变化后也能取得相近结果。",refs:[1,2]},
      {title:"验证时需要关注什么",text:"应在相同划分下比较基线与图模型，并用多次独立划分观察结果是否稳定，尤其要检查训练集与测试集之间的泄漏。",refs:[3,4]},
      {title:"未核实的结论",text:"这条内容不应出现在报告中。",refs:[999]}],questions:["这种差异能否在更大规模的外部数据集上复现？"]});
  });
  mock("literature:deep-lookup",async(_,req)=>{
    queries++;
    const n=req.query.startsWith("graph learning")?0:req.query.startsWith("graph classification")?1:req.query.startsWith("replication")?2:3;
    if(hold&&n>=2)await new Promise(resolve=>pending.set(req.requestId,resolve));
    const [title,text]=fixture[n];
    return {sources:[{title,text,url:"https://journal.example.org/study/"+n,kind:n%2?"page":"abstract",origin:"示例资料",year:2025-n}],warnings:[]};
  });
  mock("literature:cancel-search",(_,key)=>{const done=pending.get(key);done?.();pending.delete(key);});
  const page='[data-testid="deep-research"]';
  const go=async()=>{
    if(await run(()=>!!document.querySelector('[data-edge-trigger=navigation][aria-expanded=false]')))await click('[data-edge-trigger=navigation]');
    await click(".toolbox-trigger");await has('#sidebar-tools[open] [data-tool="deepresearch"]');
    await snap("tools");
    await click('[data-tool="deepresearch"]');await has(page);
  };
  if(process.argv.includes("--account-reopen")){
    await go();await has(".deep-report");
    assert.equal(model,0);assert.equal(queries,0);
    assert.equal(await run(()=>document.querySelectorAll(".deep-report h2").length),3);
    await click('.deep-actions button[aria-pressed]');
    await has(".deep-history-line");await click(".deep-history-line .deep-job");
    await has(".deep-report");
    console.log("PASS separate history and report survived restart without repeating requests");
    await fresh();
    await has('select[aria-label="执行模式"]');
    await run(()=>{
      const el=document.querySelector('select[aria-label="执行模式"]');
      el.value="deepresearch";el.dispatchEvent(new Event("change",{bubbles:true}));
    });
    await send("跨学科主题的独立调研");
    await has(".deep-composer textarea");
    assert.equal(await run(()=>document.querySelector(".deep-composer textarea").value),"跨学科主题的独立调研");
    assert.equal(model+queries,0);
    console.log("PASS dedicated composer mode pre-fills the independent workspace without model charges");return;
  }
  const composer=".conversation-composer form";
  await input(composer+" textarea","/deepresearch "+topic);
  await click(composer+" button[type=submit]:enabled");await has(".deep-composer textarea");
  assert.equal(await run(()=>document.querySelector(".deep-composer textarea").value),topic);
  assert.equal(model,0);assert.equal(queries,0);
  await snap("start");
  await click(".deep-composer button[type=submit]");
  await wait(()=>pending.size===2,"gap-driven second pass");
  assert.equal(queries,4);assert.equal(model,2);await has(".deep-gaps");
  await snap("process");
  await click(".deep-output button");await has(".deep-output button.deep-primary");
  await wait(()=>!pending.size,"parallel cancellation");
  hold=false;
  await click(".deep-output button.deep-primary");await has(".deep-report");
  assert.equal(queries,6);assert.equal(model,4);
  assert(!await run(()=>document.querySelector(".deep-report").innerText.includes("未核实的结论")));
  assert.equal(await run(()=>document.querySelectorAll(".deep-ref").length),4);
  await snap("report");
  for(const format of ["docx","xlsx","md"]){
    const file=join(directory,"qa-report."+format);
    const saved=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Save timed out: "+format)),8000);
      win.webContents.session.once("will-download",(_,item)=>{
        item.setSavePath(file);
        item.once("done",(_e,state)=>{clearTimeout(timer);state==="completed"?resolve():reject(Error(state));});
      });
    });
    await run(fmt=>{
      const el=document.querySelector(".deep-export select");
      el.value=fmt;el.dispatchEvent(new Event("change",{bubbles:true}));
    },format);
    await click(".deep-export button");await saved;
    const data=await readFile(file);
    if(format==="md")assert(data.toString().includes(fixture[0][1]));
    else assert.equal(data.readUInt16BE(0),0x504b);
    if(folder)await writeFile(join(folder,"test-report."+format),data);
  }
  console.log("PASS actual desktop Word, Excel and Markdown exports to temporary directory");
  await click(".deep-ref");await has('.deep-sources article[data-focus=true] blockquote');
  assert.equal(await run(()=>document.querySelector(".deep-sources blockquote").innerText),fixture[0][1]);
  await snap("sources");
  await click(".deep-back");await has(".deep-report");
  await click(".deep-actions .deep-light");
  await has(".deep-composer textarea");
  await win.setContentSize(840,660);
  await snap("compact");
  assert(await run(()=>document.querySelector(".deep-page").scrollWidth<=document.querySelector(".deep-page").clientWidth+1));
  console.log("PASS slash handoff, explicit start, two directions, gap follow-up, pause/resume, clickable citations, invalid reference rejected");
}
