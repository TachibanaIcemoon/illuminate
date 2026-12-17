// In-process fixtures for reproducible tests without an API key, account or Internet.
import assert from "node:assert/strict";
import { session } from "electron";

export async function testReading({mock,run,wait,has,input,click,tools,choose,byText,snapshot}) {
  const doi="10.9999/qa";
  const title="HPLC analysis of reference samples";
  const work={id:"https://openalex.org/W77",display_name:title,doi,publication_year:2024,
    authorships:[{author:{display_name:"Lin Lee"}}],cited_by_count:8,
    primary_location:{source:{display_name:"Analytical Methods"}},
    abstract_inverted_index:{Reference:[0],samples:[1],for:[2],HPLC:[3],analysis:[4]}};
  const visits=new Set();
  const isolated=session.fromPartition("illuminate-literature",{cache:false});
  Object.defineProperty(isolated,"fetch",{configurable:true,value:async function(input,init) {
    const url=new URL(String(input));
    visits.add(url.hostname);
    assert.equal(init.credentials,"omit");
    if(url.hostname==="api.openalex.org"){
      if(url.pathname!=="/works")return Response.json({...work,referenced_works:["https://openalex.org/W78"]});
      const filter=url.searchParams.get("filter")||"";
      if(filter.startsWith("openalex_id:"))return Response.json({results:[{id:"W78",display_name:"Referenced method"}]});
      if(filter.startsWith("cites:"))return Response.json({results:[{id:"W79",display_name:"New applications"}],meta:{count:8}});
      return Response.json({results:[work]});
    }
    if(url.hostname==="api.crossref.org")return Response.json({message:{items:[{DOI:doi,title:[title]}]}});
    if(url.hostname==="www.ebi.ac.uk")return Response.json({resultList:{result:[{title,doi,pmid:"123"}]}});
    if(url.hostname==="eutils.ncbi.nlm.nih.gov")return Response.json({esearchresult:{idlist:[]}});
    if(url.hostname==="export.arxiv.org")return new Response("<feed><entry><title>HPLC calibration</title><id>https://arxiv.org/abs/2401.55555v1</id></entry></feed>");
    throw Error("unexpected host");
  }});
  mock("literature:environment",async()=>({installed:true,version:"0.9.1",school:{enabled:false},platforms:[],configEntries:[],
    adapterSettings:{catalogMode:"auto",autoImportToPreview:true,autoVerifyDoi:true}}));
  let request;
  mock("literature:enqueue-download",async(_e,opts)=>{request=opts;return [];});
  await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]',"色谱方法研究");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await has('.rail-project-row [aria-label="管理项目 色谱方法研究"]');
  await click(".sidebar-new-conversation button:enabled");
  await choose(".window-chat-project select","default-workspace");
  await tools("literature");
  await choose(".lit-engine-picker","federated");
  await wait(()=>run(()=>document.querySelector(".lit-engine-picker")?.value==="federated"),"engine saved");
  const target=await run(()=>Array.from(document.querySelectorAll(".campus-project-select option")).find(o=>o.textContent.includes("色谱方法研究"))?.value);
  assert(target&&target!=="default-workspace","created project shows in the destination menu");
  await choose(".campus-project-select",target);
  assert.equal(await run(()=>document.querySelector('select:not(.campus-project-select):has(option[value="default-workspace"])')?.value),"default-workspace");
  await click(".campus-reading input:checked");
  await has(".campus-reading input:enabled:not(:checked)");
  await click(".campus-reading input");await has(".campus-reading input:enabled:checked");
  await click('[data-sources="true"]');
  assert.equal(await run(()=>document.querySelectorAll(".lit-search-card .lit-source-chip[aria-pressed=true]").length),5);
  await snapshot("sources");
  await click('[data-sources="true"]');
  await input(".lit-search-input","HPLC");
  await byText(".lit-search-row button","开始检索");
  await wait(()=>run(()=>document.querySelectorAll(".lit-record-card").length===2),"two distinct records");
  assert.equal(visits.size,5);
  await snapshot("results");
  const data=await run(async doi=>{
    const api=window.illuminate.literature;
    return [await api.verifyDois([doi]),await api.snippets({query:"HPLC"}),await api.citations({doi,relation:"both"})];
  },doi);
  assert.equal(data[0].found[0]?.doi,doi);
  assert.equal(data[1].abstractCount,1);
  assert.equal(data[1].bodyCount,0);
  assert.equal(data[2].references.papers[0].paperId,"W78");
  assert.equal(data[2].citations.papers[0].paperId,"W79");
  console.log("PASS native five sources, deduplication, DOI, snippets and references/citations via IPC");
  await click(".lit-search-card .lit-sources-toggle:not([data-sources])");
  await input('[aria-label="按期刊过滤"]',"Analytical");
  await wait(()=>run(()=>document.querySelectorAll(".lit-record-card").length===1),"journal filter");
  await click(".lit-record-card input[type=checkbox]");
  await byText(".lit-workspace button","下载所选 1 篇至「色谱方法研究」");
  await wait(()=>!!request,"queue request");
  assert.equal(request.items.length,1);
  assert.equal(request.projectID,target);
  assert.equal(request.projectName,"色谱方法研究");
  assert.equal(request.autoImportToPreview,true);
  console.log("PASS independent destination without switching projects, sync preference and queue request");
  await has('[aria-label="待下载 DOI 列表"]');
  await byText(".lit-tabs button","多源检索");
  await has(".lit-search-input");
  assert.deepEqual(await run(()=>[
    document.querySelector(".lit-search-input").value,
    document.querySelector('[aria-label="按期刊过滤"]')?.value,
    document.querySelectorAll(".lit-record-card").length,
    document.querySelectorAll(".lit-record-card input:checked").length,
    document.querySelector(".campus-project-select").value,
  ]),["HPLC","Analytical",1,1,target]);
  console.log("PASS search query, filters, selected results and destination survive a trip to downloads");
  let checked=[];
  mock("literature:verify-dois",async (_e,dois)=>{
    checked=dois;
    return {requested:dois,found:[],notFound:dois.slice(0,1),lookupFailed:dois.slice(1)};
  });
  await byText(".lit-filter-bar button","核验 DOI");
  await has('.lit-banner[role="status"][data-tone="warning"]');
  assert.deepEqual(checked,[doi]);
  const notice=()=>run(()=>document.querySelector('.lit-banner[role="status"]')?.textContent);
  assert.match(await notice(),/未查到 1 条/);
  assert.doesNotMatch(await notice(),/无效|未注册/);
  await byText(".lit-search-card .lit-mode-pill","DOI 核验");
  await input(".lit-search-input",Array.from({length:101},(_,n)=>"10.9999/qa"+n).join(","));
  await click(".lit-search-row button[type=submit]");
  await wait(async()=>/未提交/.test(await notice()),"partial verification notice");
  assert.equal(checked.length,100);
  assert.match(await notice(),/未查到 1 条.*暂未完成 99 条.*1 条未提交/);
  console.log("PASS unmatched, failed and omitted DOI lookups are reported separately");
}
