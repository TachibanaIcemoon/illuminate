// Drive the production chat loop and IPC with a deterministic model and synthetic files.
// External bibliographic responses, the native picker and the download queue are fixtures.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import XLSX from "xlsx";

export async function auditFixtures({run,mock,directory,dialog}) {
  const folder = join(directory,"QA-data");
  await mkdir(folder);
  const doc = await PDFDocument.create();
  doc.setTitle("Probe analysis");
  doc.addPage().drawText("ILLUMINATE PROBE SAMPLE\nSynthetic document for the research assistant.\nAnother line of sample text for PDF extraction.", {x:35,y:630,size:18});
  const pdf = join(folder,"probe.pdf");
  await writeFile(pdf,await doc.save());
  dialog.showOpenDialog = async()=>({canceled:false,filePaths:[pdf]});
  const paper = await run(async()=> (await window.illuminate.library.importPDFs()).imported[0]);
  assert(paper.id);
  dialog.showOpenDialog = async()=>({canceled:false,filePaths:[folder]});
  const zip = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(zip,"_rels/.rels",Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  XLSX.CFB.utils.cfb_add(zip,"word/document.xml",Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>PROBE WORD</w:t></w:r></w:p></w:body></w:document>'));
  await writeFile(join(folder,"memo.docx"),XLSX.CFB.write(zip,{type:"buffer",fileType:"zip"}));
  const files = {
    "notes.txt":"QA-LOCAL-383",
    "series.csv":"Time,Yield\n1,20\n2,30\n3,40\n4,50\n",
    "Raman.csv":"Wavenumber,Absorbance\n100,0.1\n105,0.25\n110,0.3\n115,0.89\n120,0.4\n125,0.3\n130,0.18\n135,0.13\n140,0.08\n145,0.04\n150,0.05",
    "molecule.xyz":"2\nframe1\nH 0 0 0\nH 0 0 0.74\n2\nframe2\nH 0 0 0\nH 0 0 0.76\n",
    "density.cube":"sample\nvolume\n 1 0 0 0\n 2 1 0 0\n 2 0 1 0\n 2 0 0 1\n 1 1 0 0 0\n 1 2 3 4 5 6\n 7 8\n",
    "drawing.cdxml":'<CDXML><page><fragment id="8"><n id="10" p="0 0"/><n id="11" p="36 0" Element="8"/><b id="12" B="10" E="11"/></fragment></page></CDXML>',
    "Test-01.csv":"Sample,RT (min),Peak Area\nTest-01,1.2,21",
  };
  for (const [key,value] of Object.entries(files)) await writeFile(join(folder,key),value);
  const records = [0,1].map(n=>({id:"record"+n,title:"QA probe "+n,authors:["Test"],year:2024,
    doi:"10.9999/qaprobe"+n,abstract:"Synthetic metadata",sources:["crossref"],source:"crossref", supplements:[]}));
  const [{doi,id:recordId}] = records;
  const papers = records.map(r=>({...r,id:"doi:"+r.doi}));
  const publicItems = records.map(r=>({
    id:"doi:"+r.doi,title:r.title,authors:r.authors,year:r.year,journal:"QA Journal",
    doi:r.doi,abstract:r.abstract,isOpenAccess:true,accessTier:"oa_direct_pdf",
    oaChannelLabel:"Crossref OA",openAccessPdfUrl:"https://example.org/"+r.id+".pdf",
    isRetracted:false,editorialAlerts:[],fullTextSnippets:[],
    matchedSources:["openalex","crossref"],matchedQueries:["QA probe"],relevanceScore:92,
  }));
  const services = {
    "literature:search": {records,sourcesUsed:["crossref"]},
    "literature:verify-dois": {found:records,lookupFailed:[],notFound:[]},
    "literature:snippets": {items:[{paper:records[0],text:"QA probe",source:"abstract"}]},
    "literature:citations": {references:[records[1]],citations:[]},
    "literature:open-in-preview": {paperId:paper.id,record:records[0]},
    "literature:public-lookup": {
      query:"QA probe",executedQueries:["QA probe"],
      sourcesQueried:["openalex","crossref","europepmc","pubmed","arxiv","semanticscholar","dblp"],
      items:publicItems,
      traces:[{source:"openalex",query:"QA probe",status:"ok",count:2,durationMs:12},{source:"crossref",query:"QA probe",status:"ok",count:2,durationMs:15}],
      totalRawHits:4,deduplicatedCount:2,openAccessCount:2,retractedOrAlertCount:0,durationMs:18,
    },
    "literature:public-verify-bibliography": {
      totalCount:1,verifiedCount:1,mismatchCount:0,notFoundCount:0,retractedCount:0,openAccessCount:1,durationMs:14,
      results:[{index:0,candidate:{rawText:doi,parsedDoi:doi},verdict:"verified",verdictLabel:"已跨库核验",issues:[],matchedPaper:publicItems[0]}],
    },
    "citation:search": papers,
    "research:search": records,
  };
  for(const [key,value] of Object.entries(services)) mock(key,async()=>value);
  if (!existsSync(resolve("resources/atomic-runtime/python.exe"))) {
    mock("calculator:compute", async (_, req) => ({
      projectID: req.projectID,
      documentID: req.documentID,
      revision: req.revision,
      jobID: req.jobID,
      result: { kind: "slope", value: -1.125, slope: 3.75, derivative: "3*x^2 - 3" },
    }));
  }
  mock("citation:expand",async(_,root)=>({root,papers,incoming:true,outgoing:true,limited:false,notices:[],
    edges:[{from:papers[0].id,to:papers[1].id,evidence:[{source:"Crossref",url:"https://doi.org/"+doi}]}]}));
  return {paper,papers,doi,recordId};
}

export async function audit(env) {
  const {run,mock,click,wait,send,fresh,done} = env;
  const {paper,papers,doi,recordId}=await auditFixtures(env);
  // Keep the original explicit-skill regression and a plain Chinese variant.
  // Tool arguments still come from a deterministic provider, never real credentials.
  const plain=process.argv.includes("--plain-tools");
  const questions={
    list_projects:"列出所有项目",list_project_assets:"当前项目里有哪些资料",get_project_local_folder:"列出工作文件夹的内容",
    list_project_files:"查看项目文件列表",search_project_files:"在当前目录搜索包含 QA-LOCAL 的文件",
    read_project_file:"读取 notes.txt 的内容",create_project_directory:"创建一个名为 output 的目录",
    write_project_file:"新建 output/test.md 并写入 QA initial",edit_project_file:"把 output/test.md 里的 initial 改成 final",
    save_note:"保存一条标题为 QA note 的笔记，内容为 QA saved",
    create_literature_folder:"创建文献文件夹 QA papers",list_literature_folders:"列出所有文献文件夹",
    assign_folder_to_project:"解除 QA papers 文献文件夹的关联",
    read_docx:"帮我整理 memo.docx 的标题与正文",ocr_scan:"用 OCR 提取 probe.pdf 第一页的英文文字",
    read_paper:"提取已导入的 Probe analysis 这篇论文的正文",read_knowledge:"读取本地知识网络",
    citation_search:"在知识网络里匹配 QA probe",citation_expand:"展开 "+doi+" 的引文网络",
    citation_compare:"比较 "+doi+" 与 10.9999/qaprobe1 的引用路径",read_citation_network:"读出上次保存的引文网络",
    search_literature:"用公开学术索引查询 QA probe",paper_search_query:"用联网文献服务查询 QA probe 并核验 DOI",
    paper_verify_doi:"核验 DOI "+doi,paper_search_snippets:"寻找 probe 对应的正文片段",
    paper_citations:"列出 "+doi+" 的参考文献",
    paper_open_in_preview:"请在阅读器里打开 QA probe 0",
    public_paper_lookup:"用七大公开学术源查阅 QA probe 最新文献并核验 OA 状态",
    verify_bibliography_citations:"核验参考文献 DOI "+doi+" 是否存在幻觉或撤稿",
    calculate_math:"使用计算器验证三次函数在一点五处的切线斜率",analyze_data:"统计 series 的数据表",analyze_spectrum:"对拉曼光谱做寻峰",spectrum_interpretation:"解读拉曼谱图",
    analyze_molecule:"统计分子轨迹 RMSD",analyze_volume:"分析电子密度网格沿 Z 轴的平面平均",
    reactio_draw:"新建一份甲醇的二维图稿",reactio_import:"导入 drawing.cdxml 图稿",
    modeling_tool:"检查三维建模能力",list_models:"列出已有三维模型",
    import_hplc_archive:"导入 Test-01.csv 色谱文件",list_hplc_batches:"列出 HPLC 批次",
    read_hplc_batch:"读取最新的 HPLC 批次",plot_hplc_curve:"按样品绘制 HPLC 总峰面积柱状图",
    create_photoreaction_bo_project:"新建一个名为 QA design 的光还原反应项目",
    list_reaction_projects:"列出历史反应项目",read_reaction_project:"读取 QA design 反应项目",
    screen_reaction_conditions:"对已有反应项目进行四组因子筛选",rank_reaction_conditions:"对已有反应项目按产率排序两个候选点",
    backfill_hplc_to_reaction:"把 HPLC 结果回填到指定反应项目",
    experiment_plan_workflow:"规划一轮实验工作流",experiment_run_workflow:"运行一次实验工作流",
    design_generate_plan:"采用拉丁超立方产生 8 组首轮实验",separate_plan_purification:"为 150 mg 样品生成柱层析纯化方案",
    optimization_recommend_next:"用贝叶斯优化推荐三组候选",
    terminal_open_session:"打开 CMD 终端",terminal_list_sessions:"查看终端会话",
    terminal_run_command:"在 CMD 终端执行 type notes.txt",terminal_read_output:"读取当前终端输出",
    create_project:"新建项目 QA other",open_workspace:"把当前工作区切换到数据分析页面",
  };
  let call, receipt, utterance;
  const catalog = new Set(), passed = new Set(), failures = [];
  mock("ai:generate", async(_,system,history)=>{
    if(system.includes("spectrum_agent")) return JSON.stringify({summary:"QA谱图回执",findings:["本地计算结果"],limitations:[]});
    if(system.includes("意图路由")) return JSON.stringify(plain?{kind:"task"}:{kind:"task",skill:"/project"});
    if(!system.includes("用户当前请求：")) return "{}";
    for (const match of system.split("modeling_tool {")[0].matchAll(/^([a-z]+(?:_[a-z]+)+) \{/gm)) catalog.add(match[1]);
    if (system.includes("modeling_tool {")) catalog.add("modeling_tool");
    if(plain && !system.includes("用户当前请求："+utterance)) throw Error("request not forwarded");
    if(call && !history.at(-1).content.startsWith("工具 ")) {
      const request = call;
      call = undefined;
      return JSON.stringify(request);
    }
    const result = history.at(-1).content;
    if(result.startsWith("工具 read_paper 返回实际结果") && result.includes("ref=")){
      const ref=/ref=([a-zA-Z0-9-]+)/.exec(result)[1];
      return JSON.stringify({action:"tool",tool:"read_tool_result",arguments:{ref,query:"PROBE"}});
    }
    if(result.startsWith("工具 read_tool_result ") && history.at(-3)?.content.startsWith("工具 read_paper ")){
      assert.match(result,/^工具 read_tool_result 返回实际结果/);
      assert.match(result,/PROBE/);
      passed.add("read_tool_result");
      receipt=history.at(-3).content;
      return "QA 已复查论文回执";
    }
    receipt = result;
    return "QA 已收到回执";
  });
  const test = async (tool,args={},question="核对资料",assertion,expected=tool) => {
    receipt=undefined;
    call={action:"tool",tool,arguments:args};
    try {
      await fresh();
      utterance=plain ? (questions[tool]??question) : "/project "+question;
      if(plain && tool==="list_project_assets" && args.query)utterance="在项目资料中找 QA note";
      if(plain && tool==="inspect_asset" && question==="核对资料")utterance="查看"+(args.namespace==="hplc"?"色谱批次":"反应项目")+"的已保存资料";
      if(plain)assert(!utterance.startsWith("/")&&utterance!=="核对资料",tool);
      await send(utterance);
      // Citation path requests can finish locally without another model call.
      // Verify the persisted tool and both DOI arguments, not just screen text.
      if(plain && tool==="citation_compare"){
        await done(1);
        const activity=await run(async topic=>{
          const db=await new Promise((ok,fail)=>{
            const q=indexedDB.open("illuminate-workbench");
            q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error);
          });
          try {
            const rows=await new Promise((ok,fail)=>{
              const q=db.transaction("documents","readonly").objectStore("documents").getAll();
              q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error);
            });
            return rows.find(r=>r.namespace==="conversations"&&r.record.messages[0]?.content===topic)?.record.messages[1]?.tools?.[0];
          } finally {db.close();}
        },utterance);
        assert.equal(activity?.tool,tool);
        assert.equal(activity.state,"complete");
        const input=JSON.parse(activity.arguments);
        assert.equal(input.from,args.from);assert.equal(input.to,args.to);
        assert.equal(input.view,"paths");
        assert.equal(JSON.parse(activity.result).kind,"citation");
        passed.add(tool);console.log("OK",tool,"direct path receipt");return;
      }
      let approved=false;
      await wait(async()=>{
        if (!approved && await run(()=>!!document.querySelector(".local-sheet footer .primary-button:enabled"))) {
          approved=true;
          await click(".local-sheet footer .primary-button");
        }
        return receipt || await run(()=>!!document.querySelector(".conversation-message .research-message-error"));
      },tool);
      assert(receipt?.startsWith("工具 "+expected+" 返回实际结果"),String(receipt).slice(0,190));
      const body=receipt.slice(receipt.indexOf("\n")+1);
      assert(body.trim() && body !== '{"cancelled":true}');
      if(assertion) assert.match(body,assertion);
      let value=body;
      try { value=JSON.parse(body); } catch { /* text receipt */ }
      console.log("OK",tool,body.replace(/\s+/g," ").slice(0,78));
      passed.add(expected);
      await pause(50);
      return value;
    } catch(err) {
      console.log("FAIL",tool,err.message.slice(0,220));
      failures.push(tool);
      return {};
    }
  };
  await test("list_projects");
  await test("bind_project_local_folder",{},"绑定工作文件夹",/"bound":\s*true/);
  await test("get_project_local_folder",{},"列出本地目录",/notes\.txt/);
  await test("list_project_files",{},"列出文件",/memo\.docx/);
  await test("search_project_files",{query:"QA-LOCAL",inContent:true},"搜索工作目录",/notes\.txt/);
  await test("read_project_file",{path:"notes.txt"},"读取文件",/QA-LOCAL-383/);
  await test("create_project_directory",{path:"output"},"创建目录");
  await test("write_project_file",{path:"output/test.md",content:"QA initial"},"新建文件");
  await test("edit_project_file",{path:"output/test.md",oldText:"initial",newText:"final"},"修改文件");
  await test("save_note",{title:"QA note",markdown:"QA saved"},"保存笔记");
  const lib=await test("create_literature_folder",{name:"QA papers"},"新建文献文件夹");
  await test("list_literature_folders",{},"列出文献文件夹",/QA papers/);
  await test("assign_folder_to_project",{folderId:lib.folder?.id ?? "QA papers",linked:false},"解除文献文件夹关联");
  await test("read_docx",{path:"memo.docx"},"提取文档",/PROBE WORD/);
  await test("ocr_scan",{path:"probe.pdf",language:"eng",from:1,to:1},"识别扫描件",/PROBE|SAMPLE/i);
  await test("read_paper",{id:paper.id},"读取论文",/PROBE/);
  await test("read_knowledge");
  await test("citation_search",{query:"QA probe"});
  const graph=await test("citation_expand",{paper:doi});
  await test("citation_compare",{from:doi,to:papers[1].doi});
  await test("read_citation_network",{id:graph.network?.id});
  await test("search_literature",{query:"QA probe"});
  await test("paper_search_query",{query:"QA probe"});
  await test("paper_verify_doi",{dois:[doi]});
  await test("paper_search_snippets",{query:"probe"});
  await test("paper_citations",{doi});
  await test("public_paper_lookup",{query:"QA probe"});
  await test("verify_bibliography_citations",{entries:[doi]});
  for (const path of ["series.csv","Raman.csv","molecule.xyz","density.cube","drawing.cdxml"]) await test("analyze_project_file",{path},"分析 "+path);
  const assets = await test("list_project_assets");
  const rows=Array.isArray(assets)?assets:assets.entries ?? assets.firstValues ?? [];
  assert(!rows.some(r=>r.namespace==="conversations"));
  const filtered = await test("list_project_assets",{namespace:"notes",query:"QA note"});
  assert.equal(filtered.length,1);
  const key=ns=>rows.find(r=>r.namespace===ns)?.id || "";
  await test("inspect_asset",{namespace:"notes",id:key("notes")},"查看笔记",/QA saved/);
  await test("inspect_asset",{namespace:"citation-network",id:graph.network?.id},"查看引用网络");
  await test("analyze_data",{id:key("analysis"),mode:"statistics",x:0,ys:[1]});
  await test("calculate_math",{action:"slope",expressions:["x^3 - 3*x"],at:1.5},"用计算器求三次函数切线斜率",/3\.75/);
  await test("analyze_spectrum",{id:key("spectroscopy"),spectrumIndex:0});
  await test("spectrum_interpretation",{id:key("spectroscopy"),spectrumIndex:0});
  await test("analyze_molecule",{id:key("molecules"),mode:"trajectory"});
  await test("analyze_volume",{id:key("wavefunction"),axis:2});
  await test("reactio_draw",{smiles:"CO",title:"Methanol"},"绘制结构",/"saved":true/);
  await test("reactio_import",{path:"drawing.cdxml"},"导入图稿",/"saved":true/);
  await test("modeling_tool",{tool:"get_capabilities",arguments:{}});
  await test("list_models",{},"列出三维结构",undefined,"modeling_tool");
  const h = await test("import_hplc_archive",{path:"Test-01.csv"},"导入色谱文件");
  await test("list_hplc_batches");
  await test("read_hplc_batch",{id:h.batchID});
  await test("inspect_asset",{namespace:"hplc",id:h.batchID});
  await test("plot_hplc_curve",{id:h.batchID,prompt:"绘制总峰面积",chartKind:"bar",xAxis:"sample"});
  const rx = await test("create_photoreaction_bo_project",{name:"QA design"},"创建光反应项目");
  const id=rx.projectId;
  await test("list_reaction_projects");
  await test("read_reaction_project",{id});
  await test("inspect_asset",{namespace:"reaction",id});
  await test("screen_reaction_conditions",{id,design:"doe",sampleSize:4});
  await test("rank_reaction_conditions",{id,count:2,objectives:[{metric:"yieldPct",direction:"maximize",weight:1}]});
  await test("backfill_hplc_to_reaction",{reactionProjectId:id,hplcBatchId:h.batchID},"检查色谱回填");
  const goal="设计第一轮试验矩阵";
  await test("experiment_plan_workflow",{goal});
  await test("design_generate_plan",{objectiveText:goal,method:"latin_hypercube",sampleCount:8});
  await test("separate_plan_purification",{title:"QA separation",crudeMassMg:150});
  await test("optimization_recommend_next",{title:"QA next",batchSize:3});
  await test("experiment_run_workflow",{goal});
  const existingSessions=await run(async()=> (await window.illuminate.terminal.listSessions()).map(s=>s.id));
  await test("terminal_open_session",{shell:"cmd"},"打开 CMD 终端");
  await test("terminal_list_sessions",{},"查看终端会话");
  await test("terminal_run_command",{shell:"cmd",command:"type notes.txt"},"用 CMD 运行命令 type notes.txt",/QA-LOCAL-383/);
  await test("terminal_read_output",{},"查看终端输出");
  // Let ConPTY tear down only sessions created in this isolated fixture
  // before the final reader navigation and application shutdown.
  await run(async keep=>{
    const terminal=window.illuminate.terminal;
    for(const {id} of await terminal.listSessions())if(!keep.includes(id))await terminal.close(id);
  },existingSessions);
  await wait(()=>run(async keep=>(await window.illuminate.terminal.listSessions()).every(s=>keep.includes(s.id)),existingSessions),"test sessions closed");
  await test("create_project",{name:"QA other"},"新建项目");
  await test("open_workspace",{workspace:"data"},"打开数据分析");
  await test("paper_open_in_preview",{recordId},"打开论文");
  const missing=[...catalog].filter(tool=>!passed.has(tool));
  console.log("CHAT TOOL AUDIT",passed.size,"passed",catalog.size,"advertised",missing,"missing",failures,"failed");
  assert(catalog.has("calculate_math")&&catalog.size>=61);
  for(const tool of ["search_literature","paper_search_query","paper_verify_doi","paper_citations","paper_search_snippets","paper_open_in_preview","public_paper_lookup","verify_bibliography_citations"])
    assert(catalog.has(tool)&&passed.has(tool),tool);
  for(const removed of ["paper_download","paper_journal_metrics"])assert(!catalog.has(removed),removed);
  assert.deepEqual(missing,[]);
  assert.deepEqual([...passed].filter(tool=>!catalog.has(tool)),[]);
  assert.deepEqual(failures,[]);
}
