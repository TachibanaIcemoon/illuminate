// Drive the production chat loop and IPC with a deterministic model and synthetic files.
// External bibliographic responses, the native picker and the download queue are fixtures.
import assert from "node:assert/strict";
import { join } from "node:path";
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
  const services = {
    "literature:search": {records,sourcesUsed:["crossref"]},
    "literature:list-records": [],
    "literature:public-lookup": {
      query: "QA probe",
      executedQueries: ["QA probe"],
      sourcesQueried: ["openalex", "crossref"],
      items: [{
        id: "lookup0",
        title: "QA probe 0",
        authors: ["Test"],
        year: 2024,
        journal: "QA Journal",
        doi,
        isOpenAccess: true,
        matchedSources: ["openalex", "crossref"],
        matchedQueries: ["QA probe"],
        relevanceScore: 1,
        fullTextSnippets: [],
        abstract: "Synthetic lookup abstract",
      }],
      traces: [{ source: "openalex", query: "QA probe", status: "ok", count: 1, durationMs: 5 }],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      durationMs: 5,
    },
    "literature:verify-dois": {found:records,lookupFailed:[],notFound:[]},
    "literature:snippets": {items:[{paper:records[0],text:"QA probe",source:"abstract"}]},
    "literature:metrics": {configured:true,rows:[{journal:"QA",status:"not_found"}]},
    "literature:citations": {references:[records[1]],citations:[]},
    "literature:enqueue-download": [{...records[0],taskId:"qa",status:"queued",supplements:[]}],
    "literature:open-in-preview": {paperId:paper.id,record:records[0]},
    "citation:search": papers,
    "research:search": records,
  };
  for(const [key,value] of Object.entries(services)) mock(key,async()=>value);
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
    search_literature:"用公开学术索引查询 QA probe",paper_search_query:"用多源文献服务查询 QA probe 并核验 DOI",
    paper_verify_doi:"核验 DOI "+doi,paper_search_snippets:"寻找 probe 对应的正文片段",
    paper_journal_metrics:"查询 QA 期刊的分区",paper_citations:"列出 "+doi+" 的参考文献",
    paper_download:"下载 DOI "+doi+" 的全文",paper_open_in_preview:"请在阅读器里打开 QA probe 0",
    public_paper_lookup:"通过公开学术接口查阅并核验 QA probe 论文",
    lookup_paper_passages:"检索已导入条目中 PROBE 对应的正文片段与页码",
    lookup_extract_table_and_smiles:"解析实验筛选段落并提取表格与 SMILES 结构式",
    lookup_extract_si_fingerprints:"提取补充材料中的核磁谱学指纹并核验化学位移",
    lookup_watch_digest:"查看课题追踪订阅清单与巡检简报",
    lookup_diagnose_sota_benchmark:"对标实测产率与 SOTA 基准数值差距",
    compute_kinetics_and_gibbs:"根据多温度速率常数拟合阿伦尼乌斯活化能与艾林焓熵",
    simulate_hrms_and_deconvolve:"模拟分子式 C6H4O3 加合离子的高分辨质谱同位素包络",
    compute_stoichiometry_and_green_metrics:"核算 1 mmol 规模试剂称量质量与 CHEM21 绿色化学指标",
    evaluate_electro_and_photocatalysis:"基于 420 nm 辐照功率与产物毫摩尔数计算表观量子产率 AQY",
    audit_literature_conflicts_and_si:"核验表征段落的核磁谱学完整性与跨来源证据冲突",
    synthesize_literature_corpus:"综合提取文献段落中的核验 CAS 化学物质清单与缩略语词表",
    export_fair_rocrate_provenance:"导出课题 FAIR RO-Crate 溯源归档包与 SHA-256 摘要",
    run_scientific_suite_engine:"调用科研计算引擎核验阿司匹林 CAS 注册号 50-78-2 模十校验位",
    analyze_data:"统计 series 的数据表",analyze_spectrum:"对拉曼光谱做寻峰",spectrum_interpretation:"解读拉曼谱图",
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
    receipt = history.at(-1).content;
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
  await test("paper_journal_metrics",{journals:["QA"]});
  await test("paper_citations",{doi});
  await test("paper_download",{items:[{doi}]},"下载这篇论文",/queued/);
  await test("public_paper_lookup",{query:"QA probe"},"公开学术接口查阅论文",/qaprobe/i);
  await test("lookup_paper_passages",{query:"PROBE",paperId:paper.id},"检索论文原文片段",/PROBE/i);
  await test("lookup_extract_table_and_smiles",{text:"Entry | Catalyst | Solvent | Yield\n1 | Pd(OAc)2 | toluene | 92%"},"提取文献表格与结构",/toluene|92/i);
  await test("lookup_extract_si_fingerprints",{text:"Compound 1: 1H NMR (400 MHz, CDCl3) delta 7.82 (d, J = 8.0 Hz, 2H), 3.91 (s, 3H)."},"提取补充材料谱学指纹",/7\.82/);
  await test("lookup_watch_digest",{action:"list"},"查看文献追踪订阅",/"action":\s*"list"/);
  await test("lookup_diagnose_sota_benchmark",{text:"[Lit 1] Pd/C in water at 80 °C for 4 h gave 94% yield.",measuredYieldPercent:88,measuredTemperatureC:60,measuredTimeHours:2,measuredSolvent:"water"},"诊断实测与文献基准差距",/94|88/);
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
  await test("compute_kinetics_and_gibbs",{points:[{temperatureK:300,rateConstant:0.012},{temperatureK:320,rateConstant:0.048},{temperatureK:340,rateConstant:0.165}]},"拟合阿伦尼乌斯与艾林参数",/activationEnergy|deltaH|Eyring|Arrhenius/i);
  await test("simulate_hrms_and_deconvolve",{formula:"C6H4O3",adduct:"[M+H]+"},"模拟高分辨质谱同位素包络",/125\.02/);
  await test("compute_stoichiometry_and_green_metrics",{solvent:"water",limitingSubstrateMmol:1,reagents:[{name:"HMF",role:"limiting_substrate",phase:"solid",molecularWeightGPerMol:126.11,equivalents:1}]},"计算化学计量称量与绿色化学指标",/126\.1|recommended|HMF/i);
  await test("evaluate_electro_and_photocatalysis",{wavelengthNm:420,irradianceMwPerCm2:10,illuminatedAreaCm2:1,irradiationTimeSec:3600,productMmol:0.05,electronsPerMolecule:2},"计算表观量子产率",/aqyPercent|photon/i);
  await test("audit_literature_conflicts_and_si",{text:"Compound A: 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H). 13C NMR (100 MHz, CDCl3) delta 179.2."},"审查补充材料合规性与证据冲突",/readinessScore|nmr|compliance|conflict/i);
  await test("export_fair_rocrate_provenance",{topicQuery:"HMF oxidation"},"导出科研溯源归档包",/ro-crate|sha256|SHA256/i);
  await test("run_scientific_suite_engine",{action:"compute",engineId:"casRegistryValidator",functionName:"validateCasNumber",args:["50-78-2"]},"核验阿司匹林 CAS 号校验位",/50-78-2|valid/i);
  await test("synthesize_literature_corpus",{text:"Aspirin (CAS 50-78-2) was oxidized using Density Functional Theory (DFT) under N2 (NSFC 22372001)."},"提取多文献 CAS 清单与缩略语档案",/50-78-2|DFT/i);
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
  assert(catalog.size>=75);
  assert.deepEqual(missing,[]);
  assert.deepEqual([...passed].filter(tool=>!catalog.has(tool)),[]);
  assert.deepEqual(failures,[]);
}
