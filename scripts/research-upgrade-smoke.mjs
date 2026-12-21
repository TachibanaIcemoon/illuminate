// Launch two builds with a single temporary library owned by agent-dialog-smoke.mjs.
// Only a trusted local v0.20.0-alpha baseline should be supplied as --previous-asar.
import assert from "node:assert/strict";
import {join} from "node:path";
import {readFile,writeFile} from "node:fs/promises";
import {setTimeout as pause} from "node:timers/promises";

export async function upgradeStudy({target,directory,run,click,byText,send,has,wait,done,mock,input,choose,snapshot}){
  const version=JSON.parse(await readFile(join(target,"package.json"),"utf8")).version;
  const preparing=process.argv.includes("--upgrade-prepare");
  const current=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8")).version;
  assert.equal(version,preparing?"0.20.0-alpha":current);
  const location=join(directory,"legacy-receipt.json");
  const calls=[];
  mock("literature:search",async()=>({records:[],sourcesUsed:["fixture"]}));
  mock("research:search",async()=>[]);
  mock("literature:verify-dois",async()=>({found:[],lookupFailed:[],notFound:[]}));
  mock("ai:generate",async(_,system)=>{
    calls.push(system);
    if(system.includes("实验设计助手"))return JSON.stringify({rows:[[10],[20],[30],[40]]});
    if(system.includes("研究助理"))return JSON.stringify({
      summary:"合成实验",steps:["验证原记录","检查范围"],pending:[],findings:[],ranking:[],
      recipe:{reactants:"样品 A",target:"X",catalyst:"对照 B",fixed:"同一批次",variables:"温度 10–40 °C",count:4,readout:"合成测试"},
      proposal:{baseline:"验证",controls:"对照",readout:"产率",decision:"复验"}});
    if(system.includes("查看真实工具结果"))return "只保留已确认结果。";
    return "{}";
  });
  const importOne=owner=>run(async projectID=>{
    const api=window.illuminate.hplc;
    let b=await api.drop([{path:"R1-01.csv",bytes:new TextEncoder().encode("Sample,RT (min),Peak Area\nR1-01,1.2,416")}],projectID);
    b=await api.calibration(b.id,b.revision,{compound:"X",source:"synthetic",points:[],
      retentionMin:1.2,slope:1000,intercept:0,correlation:1,rangeMgMl:[0.1,1]});
    b=await api.save(b.id,b.revision,{...b.config,reaction:{initialMmol:1,dilutionFactor:1,volumeMl:100},
      analytes:[{...b.config.analytes.find(a=>a.name==="X"),role:"product",retentionMin:1.2,
        molecularWeight:100,productPerSubstrate:1,curveID:b.curves.at(-1).id}]});
    return {id:b.id,revision:b.revision,owner:b.projectID};
  },owner);
  const currentOwner=()=>run(()=>document.querySelector('[aria-label="对话绑定项目"]').value);
  const draft=".conversation-composer textarea";
  const note="未发送的迁移测试草稿";
  const openImport=()=>byText(".conversation-message:last-child .result-entry button","导入数据");
  if(preparing){
    await click('button[aria-label="项目"]');await click('[aria-label="创建项目"]');
    const dialog='dialog[aria-labelledby="project-editor-title"]';
    await input(dialog+" input[required]","迁移测试");await click(dialog+" [type=submit]");
    await click('.rail-add-chat[aria-label="在迁移测试中新建对话"]');
    await send("我想研究 LegacyQA 反应，目标产物是 X");await done(1);
    await input('textarea[aria-label="首轮实验条件"]',"目标产物：X\n温度 10–40 °C，共 4 组。");
    await click(".screening-edit .primary-button:enabled");await done(2);
    const batch=await importOne();
    assert.equal(batch.owner,undefined);
    await openImport();await choose('[aria-label="已有 HPLC 批次"]',batch.id);
    await byText(".batch-linker button","确认回填 1 组并分析");await done(3);
    await wait(()=>run(()=>document.querySelector(".journey-best")?.innerText.includes("41.6%")),"old quantitative result");
    await input(draft,note);
    await pause(450);
    await writeFile(location,JSON.stringify({owner:await currentOwner(),batch}));
    console.log("PASS v0.20.0-alpha created a non-default project, approved matrix, legacy HPLC link and unsent draft");
    return;
  }
  const {owner,batch}=JSON.parse(await readFile(location,"utf8"));
  await click('button[aria-label="项目"]');await click('.rail-project-name[title="迁移测试"]');
  await has(".project-progress .progress-continue");
  assert.match(await run(()=>document.querySelector(".project-progress").innerText),/已回填 1 \/ 4/);
  await click(".progress-continue");await done(3);
  assert.equal(await currentOwner(),owner);
  assert.equal(await run(q=>document.querySelector(q).value,draft),note);
  await wait(()=>run(()=>document.querySelector(".journey-best")?.innerText.includes("41.6%")),"restored real measurement");
  const again=await importOne(owner);
  await openImport();
  await wait(()=>run(id=>[...document.querySelector('[aria-label="已有 HPLC 批次"]').options].some(o=>o.value===id),batch.id),"legacy association");
  await choose('[aria-label="已有 HPLC 批次"]',again.id);
  await has(".batch-audit");
  assert.match(await run(()=>document.querySelector(".batch-audit").innerText),/不可重复回填/);
  await byText(".batch-linker button","取消预览");
  await input(draft,"");
  await send("R1-02 产率 0%");await done(4);
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .journey-best")?.innerText.includes("41.6%")),"legacy plan continues");
  const before=calls.length;
  await send("上次做到哪里了？还缺哪些样品？");await done(5);
  assert.match(await run(()=>document.querySelector(".study-reply").innerText),/已回填 2 \/ 4/);
  assert.equal(calls.length,before);
  await snapshot("upgraded-project");
  console.log("PASS v"+version+" restored the same project and draft, rejected a duplicate and continued the old plan");
}
