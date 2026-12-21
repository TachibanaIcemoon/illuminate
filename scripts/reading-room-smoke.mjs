// A disposable research library. All page text, measurements and model replies are synthetic.
import * as XLSX from "xlsx";
import assert from "node:assert/strict";
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {join} from "node:path";
import {writeFile,readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";

const titles=[
  "Solvent effects in selective photocatalysis at the interface",
  "Tracking changes in a model catalytic system",
  "Periodic calculations of interfacial charge transfer",
  "光催化中的溶剂效应与界面电荷转移",
  "A survey of molecular descriptors for catalysis",
  "A reproducibility check for two reaction series",
  "Supplementary screening data and chromatograms",
  "Interfacial structure from a computational perspective",
  "Mapping reactive sites in confined environments",
];
export const measured=[
  "Sample A with catalyst Blue-1 in ethanol at 35 C for 2 h gave a yield of 82% and a selectivity of 95%.",
  "Sample B with catalyst Green-2 in water at 40 C for 3 h gave a yield of 68% and a selectivity of 91%.",
  "We used the PBE functional in VASP with a plane-wave cutoff of 450 eV and a 3 x 3 x 1 k-point mesh.",
];
export const heading="A comparison of interfacial environments";
export const observation="The solvent changed both selectivity and the measured response of the model system.";
export const paragraph="The same calibration curve was used for all observations in the first series.";

async function syntheticPdf(index) {
  const pdf=await PDFDocument.create();
  const body=await pdf.embedFont(StandardFonts.Helvetica);
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif=await pdf.embedFont(StandardFonts.TimesRoman);
  const blue=rgb(.09,.29,.54),ink=rgb(.07,.14,.25),muted=rgb(.35,.43,.52);
  const name=index===3?"Solvent and interface study":titles[index];
  pdf.setTitle(name);
  for(let n=0;n<3;n++){
    const page=pdf.addPage([590,800]);
    if(index===8){page.drawRectangle({x:9,y:11,width:5,height:5,color:blue});continue;}
    const draw=(line,x,y,size,font=body,color=ink)=>page.drawText(line,{x,y,size,font,color});
    draw("ILLUMINATE    /    SYNTHETIC READING SAMPLE",43,753,10,bold,blue);
    draw("0"+(index+1)+"    /    "+(n+1),503,753,10,bold,muted);
    page.drawLine({start:{x:43,y:741},end:{x:546,y:741},color:blue,thickness:1.2});

    let y=693;
    const block=(text,size=14,font=serif,color=ink,lead=21)=>{
      let line="";
      for(const word of text.split(" ")){
        if(font.widthOfTextAtSize(line+" "+word,size)>493){draw(line,43,y,size,font,color);y-=lead;line="";}
        line=(line+" "+word).trim();
      }
      draw(line,43,y,size,font,color);y-=lead+13;
    };
    block(n===0?name:n===1?"Results and discussion":"Methods and limitations",25,bold,ink,31);
    if(!n)block("A. Chen, S. Rivera   /   Laboratory Methods   /   202"+(6-index%4),11,body,muted,16);
    block(n===0?"Abstract":n===1?heading:"3.1   Experimental controls",14,bold,blue,18);
    if(n===1)block(measured[index]??"No quantitative comparison was reported for this sample.");
    block(observation+" "+paragraph);
    block("We examined the effect of the liquid environment on a model series. One sample was used as a reference. The observations are reported separately for each series to make the limitations of the comparison explicit.");
    block(n===0?"1   Introduction":n===1?"2.2   Evaluation":"3.2   Interpretation",15,bold,blue,18);
    block("Comparing two reports requires checking the units, the reference material and how the observations were collected. Measurements from one study should never be silently transferred to the other.");
    block("To support independent review, the relevant details are given in the original paragraph. All numerical entries in this document are fabricated for software testing.");
    if(index===5)block("UNSELECTED_SENTINEL_DO_NOT_SEND");
    draw("Synthetic demonstration document  /  Not a scientific publication",43,47,10,body,muted);
  }
  return pdf.save();
}

export async function seedReadingLibrary({run,directory,dialog,reload}){
  const files=[];
  for(let i=0;i<titles.length;i++){
    const file=join(directory,"article-"+(i+1)+".pdf");await writeFile(file,await syntheticPdf(i));files.push(file);
  }
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:files});
  const ids=await run(async names=>{
    const api=window.illuminate.library;
    const {imported}=await api.importPDFs();
    const db=await api.load();
    const folders=["界面与催化","计算方法"].map(name=>({id:crypto.randomUUID(),name}));
    db.folders.push(...folders);
    const refs=imported.map((p,i)=>{
      const current=db.papers.find(item=>item.id===p.id);
      const tag=i===2?"计算化学":i===1?"反应动力学":"光催化";
      Object.assign(current,{title:names[i],year:2026-i%4,authors:["A. Chen","S. Rivera"],
        journal:i%2?"Catalysis Reports":"Laboratory Methods",
        doi:"10.9999/illuminate.demo."+(i===6?0:i===7?2:i),
        addedAt:700000100-i,folderID:folders[i===2||i===7?1:0].id,isFavorite:i===0||i===3,
        tags:i===0?[tag,"界面"]:i===1||i===2||i===3?[tag]:undefined,
        readingState:i===0||i===5?"reading":i===1?"done":undefined,
        attachmentRole:i===6?"supplement":"main",parentPaperId:i===6?imported[0].id:undefined,
        notes:i===5?"UNSELECTED_PRIVATE_NOTE":"",
        analysis:i<3?{summary:"Synthetic summary",model:"fixture",createdAt:1,sourceTruncated:false,
          concepts:[{name:tag,definition:tag},{name:i===0?"密度泛函理论":"DFT",definition:"Electronic structure method",related_concepts:[tag]},
            {name:"电荷转移",definition:"合成测试",related_concepts:[i===0?"密度泛函理论":"DFT"]}]}:undefined});
      return current.id;
    });
    await api.save(db);
    return refs;
  },titles);
  assert.equal(ids.length,titles.length);await reload();
  return ids;
}

export async function readingChecks(env){
  const {run,click,wait,byText,snapshot,input,choose,win,directory,has,reload,mock}=env;
  const calls=[];
  mock("ai:generate",async(_,system,messages)=>{
    calls.push({system,messages}); throw Error("Unexpected model call in local management");
  });
  const ids=await seedReadingLibrary(env);
  const room='dialog.reading-room[open]';
  const selected=i=>'.rr-paper-table tr[data-paper="'+ids[i]+'"] input[type=checkbox]';
  const row=i=>'.rr-paper-table tr[data-paper="'+ids[i]+'"] button.rr-paper-title';
  const open=async()=>{await click('.window-detail[aria-label="整理与对照"]');await has(room);await has('.rr-paper-table');};
  const layout=async(...selectors)=>{
    for(const selector of selectors){
      const result=await run(q=>{
        const e=document.querySelector(q);if(!e||!e.checkVisibility())return "hidden";
        const r=e.getBoundingClientRect();
        if(r.left< -1||r.right>innerWidth+2||r.bottom>innerHeight+2||e.scrollWidth>e.clientWidth+2)
          return [Math.round(r.left),Math.round(r.right),Math.round(r.bottom),e.scrollWidth,e.clientWidth,innerWidth,innerHeight];
        return null;
      },selector);assert.equal(result,null,"layout "+selector+" "+JSON.stringify(result));
    }
  };
  const download=async(selector,extension)=>{
    const dest=join(directory,"library-result-"+Date.now()+"."+extension);let state="";
    win.webContents.session.once("will-download",(_evt,item)=>{
      item.setSavePath(dest);item.once("done",(_event,status)=>{state=status;});
    });
    await click(selector);await wait(()=>!!state,"export "+extension);
    assert.equal(state,"completed");return readFile(dest);
  };
  await has(".pdf-reader__canvas");
  await snapshot("reader-home",1450,920);
  const ribbon=async()=>{
    await layout(".preview-linkage-bar");
    assert(await run(()=>document.querySelector(".preview-linkage-bar").clientHeight<=47),"compact preview header");
  };
  await ribbon();
  await click('[aria-label="查看与复制题录"]');
  await has('dialog.preview-reference[open]');
  assert.match(await run(()=>document.querySelector(".preview-reference pre").textContent),/A\. Chen, S\. Rivera/);
  await byText(".preview-reference button","BibTeX");
  assert.match(await run(()=>document.querySelector(".preview-reference pre").textContent),/@article/);
  await snapshot("reference-card",1350,840);
  await byText(".preview-reference button","RIS");
  const ris=(await download(".preview-reference footer button:first-of-type","ris")).toString("utf8");
  assert(ris.includes(titles[0])&&!ris.includes("UNSELECTED")&&!ris.includes("Users"));
  await click('[aria-label="关闭题录"]');
  await click('.preview-linkage-pill[aria-pressed="false"]');
  await has('.preview-linkage-pill:nth-child(2)[aria-pressed="true"]');
  await click('[aria-label="查看与复制题录"]');
  await byText(".preview-reference button","当前补充材料");
  assert.equal(await run(()=>document.querySelector(".preview-reference h3").innerText),titles[6]);
  await byText(".preview-reference button","引用正文");
  assert.equal(await run(()=>document.querySelector(".preview-reference h3").innerText),titles[0]);
  await click('[aria-label="关闭题录"]');
  await click('.preview-linkage-pill:first-child');
  await has('.preview-linkage-pill:first-child[aria-pressed="true"]');
  await ribbon();
  console.log("PASS one-line journal bar, short citation, BibTeX, RIS download and explicit SI vs main reference");
  await open();
  await click(selected(0));await click(selected(1));await click(selected(2));
  await snapshot("library",1450,920);
  await snapshot("library-dark",1240,805,"dark");
  await layout(room,".rr-head",".rr-actions",".rr-tools",".rr-shelf-scroll");
  await snapshot("library-small",1024,720);
  await layout(room,".rr-head",".rr-actions",".rr-tools",".rr-shelf-scroll");
  await input('[aria-label="筛选本地文献"]',"10.9999/illuminate.demo.2");
  assert.equal(await run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length),2);
  assert.match(await run(()=>document.querySelector(".rr-actions").innerText),/2 篇筛选外/);
  await click('[aria-label="核对已选文献"]');
  assert.equal(await run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length),3);
  await byText(".rr-selection-head button","返回筛选");
  assert.equal(await run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length),2);
  await input('[aria-label="筛选本地文献"]',"");
  await byText('.rr-actions button',"标签");
  await input('[aria-label="批量标签"]',"周会, 候选");
  await byText('.rr-batch button',"应用到 3 篇");
  await has(".rr-done");
  await byText('.rr-actions button',"标记");
  await byText('.rr-batch button',"已读");await has(".rr-done");
  await byText('.rr-actions button',"题录");
  const bib=(await download('.rr-batch button:first-of-type',"bib")).toString("utf8");
  assert(bib.includes(titles[0])&&bib.includes(titles[1])&&bib.includes(titles[2]));
  assert(!bib.includes(titles[5])&&!bib.includes("UNSELECTED")&&!bib.includes("Users"));
  await byText('.rr-actions button',"清空");
  await click('[aria-label="关闭文献工作台"]');
  await reload();await has(".paper-row");
  const saved=await run(async()=> (await window.illuminate.library.load()).papers.map(p=>({id:p.id,tags:p.tags,state:p.readingState})));
  for(const p of saved){
    assert.equal(!!p.tags?.includes("周会"),ids.slice(0,3).includes(p.id));
    if(ids.slice(0,3).includes(p.id))assert.equal(p.state,"done");
  }
  assert.equal(calls.length,0);
  console.log("PASS scoped batch tags, reading states, filter, selected BibTeX and reload without model requests");
  let expansion=0,classification=0;
  mock("ai:generate",async(_,system,messages)=>{
    const value=JSON.parse(messages[0].content);
    assert(!JSON.stringify(value).includes("UNSELECTED"));
    if(value.query){
      assert.deepEqual(value,{query:"DFT"});expansion++;
      return JSON.stringify({terms:["Electronic structure","interfacial structure","http://example.com","dft"]});
    }
    if(value.papers){
      assert.deepEqual(value.papers.map(p=>p.title),titles.slice(0,2));
      assert(value.papers.every(p=>Object.keys(p).sort().join()==="concepts,id,title"));
      assert.equal(value.topic,"溶剂效应");
      classification++;
      return JSON.stringify({items:[
        {id:"P1",tags:["光催化","溶剂"],basis:"Solvent effects",relevance:"直接相关",reason:"题名明确讨论溶剂的影响。"},
        {id:"P2",tags:["模型体系"],basis:"model catalytic system",relevance:"待核对",reason:"题名没有说明具体溶剂。"},
        {id:"P9",tags:["无效数据"],basis:titles[8],relevance:"直接相关"}
      ]});
    }
    throw Error("Unexpected classification request");
  });
  await open();
  await click(".rr-smart-toggle");await input('[aria-label="筛选本地文献"]',"DFT");
  await has(row(0));await has(row(1));
  assert.equal(await run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length),3);
  assert.equal(expansion+classification,0);
  await byText(".rr-local-smart button","AI 扩词");
  await has(row(7));assert.equal(expansion,1);
  await snapshot("smart-search",1360,861);
  await layout(room,".rr-head",".rr-tools",".rr-local-smart",".rr-shelf-scroll");
  await click(selected(0));await click(selected(1));
  await input('[aria-label="筛选本地文献"]',"");
  await click(".rr-smart-toggle");
  await byText(".rr-actions button","智能分类");
  await has(".rr-smart[open]");
  await input('[aria-label="分类研究主题"]',"溶剂效应");
  assert.equal(classification,0);
  await byText(".rr-smart footer button","生成建议");
  await has(".rr-smart-rows section");
  assert.equal(classification,1);
  assert.equal(await run(()=>document.querySelectorAll(".rr-smart-rows section").length),2);
  assert.equal(await run(()=>document.querySelectorAll(".rr-smart-rows input:checked").length),1);
  await snapshot("smart-review",1220,810);
  await layout(room,".rr-smart",".rr-smart footer",".rr-smart-rows");
  await input('.rr-smart-rows input[type="text"]',"极性溶剂，机理");
  const tags=()=>run(async()=> (await window.illuminate.library.load()).papers.filter(p=>p.tags?.includes("极性溶剂")).map(p=>p.id));
  assert.deepEqual(await tags(),[]);
  await click(".rr-smart .rr-primary");
  await wait(()=>run(()=>!document.querySelector(".rr-smart[open]")),"applied smart tags");
  await byText(".rr-actions button","清空");
  await click('[aria-label="关闭文献工作台"]');
  await reload();await has(".paper-row");
  assert.deepEqual(await tags(),[ids[0]]);
  assert.equal(classification,1);
  console.log("PASS local topic matching, query-only expansion, scoped title-only classification, pending review, edited tags and guarded apply");
  const storedSelections=[];
  let delayNext=false,badResult=false;
  const cancels=[];
  mock("ai:cancel",async(_,scope)=>{cancels.push(scope);});
  mock("ai:generate",async(_,system,messages,max,req,format,scope)=>{
    const p=JSON.parse(messages[0].content);
    calls.push({system,p,scope});
    assert(!JSON.stringify(p).includes("UNSELECTED_PRIVATE_NOTE"));
    if(delayNext){delayNext=false;await delay(1400);return "LATE_READING_RESPONSE";}
    if(p.selection) {
      storedSelections.push(p.selection);
      assert.deepEqual(Object.keys(p).sort(),p.question?["question","selection"]:["selection"]);
      if(system.includes("选段翻译"))return "溶剂改变了模型体系的选择性及实测响应。";
      if(system.includes("选段解释"))return "原文区分了选择性与实测信号，未将两者等同。";
      return "选段只说明了溶剂会影响两项指标，具体测量方法需要回看原文。";
    }
    if(p.segments) {
      const translate=s=>{
        if(s.includes("SYNTHETIC READING"))return s;
        if(s.includes("Sample A"))return "采用样品 A 和催化剂 Blue-1，以乙醇为溶剂，在 35 C 下反应 2 h，产率为 82%，选择性为 95%。";
        if(s.includes("Results and discussion"))return "结果与讨论";
        if(s.includes("comparison of interfacial"))return "界面环境对比";
        if(s.includes("The solvent changed"))return "溶剂改变了模型体系的选择性和测量响应。第一组的所有观察均采用同一条校准曲线。";
        if(s.includes("We examined"))return "我们比较了不同液体环境下的模型体系，选择一个样品作为参照，并分别列出各组结果，明确对照的适用范围。";
        if(s.includes("Evaluation"))return "2.2  评估";
        if(s.includes("Comparing two"))return "比较两份报告时，应先核对单位、参照物和数据采集方法。一项研究中的测量结果不应直接移用到另一项研究。";
        if(s.includes("To support"))return "原始段落保留了可供核对的细节。本文所有数字均为软件测试构造。";
        if(s.includes("Synthetic demonstration"))return "合成演示文档，仅供软件测试";
        return s;
      };
      const translations=p.segments.map(r=>({id:r.id,text:translate(r.text)})).reverse();
      if(badResult){badResult=false;translations[0].id=9000;}
      return JSON.stringify({translations});
    }
    throw Error("Unexpected reader request");
  });
  if(process.env.ILLUMINATE_QA_READER_CHURN){
    for(let round=0;round<18;round++){
      const index=round%3;
      await open();await click(row(index));
      win.setContentSize(1110+(round%2)*344,742+(round%5)*36);
      await delay(190);
      await wait(()=>run(index=>{
        const layer=document.querySelector('.pdf-reader__page-surface[data-page-number="1"][data-render-state="ready"] .pdf-reader__text-layer');
        return layer?.textContent.replace(/\s+/g,"").includes("0"+(index+1)+"/1");
      },index),"first page after switching sample "+round).catch(async error=>{
        console.error(await run(()=>[...document.querySelectorAll('.pdf-reader__page-surface')].map(el=>
          [el.dataset.pageNumber,el.dataset.renderState,el.innerText.slice(0,140)])));
        throw error;
      });
    }
    console.log("PASS switching synthetic PDFs under repeated window resize");
  }
  await open();await click(row(0));
  await run(()=>{ window.qaReadingFrame=false; requestAnimationFrame(()=>{window.qaReadingFrame=true;}); });
  win.webContents.invalidate();
  await has('.pdf-reader__page-surface[data-page-number="1"][data-render-state="ready"]').catch(async error=>{
    console.error("Initial reader state",await run(()=>({visibility:document.visibilityState,frame:window.qaReadingFrame,
      page:document.querySelector('[aria-label="当前页码"]')?.value,
      scroll:document.querySelector('.pdf-reader__workspace')?.scrollTop,
      sheets:[...document.querySelectorAll('.pdf-reader__page-surface')].map(el=>
        [el.dataset.pageNumber,el.dataset.renderState,el.clientWidth,el.innerText.slice(0,45)])})));
    throw error;
  });
  const jump=async n=>{
    await run(n=>{
      const el=document.querySelector('input[aria-label="当前页码"]');
      el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,String(n));
      el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    },n);
    await wait(()=>run(n=>{
      const el=document.querySelector('.pdf-reader__page-surface[data-page-number="'+n+'"][data-render-state="ready"]');
      const host=document.querySelector('.pdf-reader__workspace');
      return el && Math.abs(host.scrollTop-Math.min(el.offsetTop-16,host.scrollHeight-host.clientHeight))<2 &&
        document.querySelector('input[aria-label="当前页码"]').value===String(n);
    },n),"reader page "+n);
    if(await run(()=>!!document.querySelector(".reading-companion .rc-page")))await wait(()=>run(n=>document.querySelector(".rc-page").innerText.includes("第 "+n+" 页"),n),"companion follows page "+n);
    await delay(280);
  };
  const selectText=async (text,page)=>{
    await run((text,page)=>{
      const layer=document.querySelector('.pdf-reader__page-surface[data-page-number="'+page+'"] .pdf-reader__text-layer');
      const el=[...layer.querySelectorAll('span')].find(n=>n.textContent.startsWith(text));
      if(!el)throw Error("Missing text "+text);
      const range=document.createRange();range.selectNodeContents(el);
      window.getSelection().removeAllRanges();window.getSelection().addRange(range);
      layer.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}));
    },text,page);
    await has('.pdf-reader__selection-toolbar');
  };
  await snapshot("reading",1480,948);
  await selectText("The solvent changed",1);
  await snapshot("selection",1480,948);
  await layout(".pdf-reader__selection-toolbar");
  await click('[aria-label="保存到项目摘录"]');await has(".pdf-open-clip");
  assert.match(await run(()=>document.querySelector(".pdf-clip-saved").innerText),/已保存到项目/);
  await click(".pdf-open-clip");await has(".rr-clip-reader");
  assert.equal(await run(()=>document.querySelectorAll(".rr-clip-line").length),1);
  await byText(".rr-clip-notes button","写批注");
  await input('[aria-label="摘录批注"]',"注意核对两组样品的测量口径。");
  await has('[aria-label="关闭文献工作台"]:disabled');
  await byText(".rr-clip-notes button","保存批注");await has(".rr-clips .rr-done");
  await snapshot("clipping",1400,890);await layout(room,".rr-clips",".rr-clips-bar",".rr-clip-reader",".rr-clip-line button");
  assert(await run(()=>{
    const [title,text,page]=[...document.querySelector(".rr-clip-line button").children].map(n=>n.getBoundingClientRect());
    return title.bottom<=text.top&&text.bottom<=page.top;
  }),"clipping rows keep separate title, excerpt and page lines");
  await byText(".rr-clip-reader button","在 PDF 中查看");await has(".pdf-reader__passage.is-current");
  await byText(".pdf-trail-back","返回摘录");await has(".rr-clip-reader");
  await click('[aria-label="关闭文献工作台"]');
  await selectText("The solvent changed",1);await click('[aria-label="保存到项目摘录"]');
  await has(".pdf-open-clip");
  assert.match(await run(()=>document.querySelector(".pdf-clip-saved").innerText),/已摘录/);
  await click(".pdf-open-clip");await has(".rr-clip-reader");
  assert.match(await run(()=>document.querySelector(".rr-clip-reader").innerText),/注意核对/);
  assert.equal(await run(()=>document.querySelectorAll(".rr-clip-line").length),1);
  await click(".rr-clip-all input");
  await click(".rr-clips-bar button:last-of-type");
  await has(".rr-clips .rr-share pre");
  assert(!await run(()=>document.querySelector(".rr-clips .rr-share pre").innerText.includes("测量口径")));
  await click('[aria-label="包含我的批注"]');
  assert.match(await run(()=>document.querySelector(".rr-clips .rr-share pre").innerText),/测量口径/);
  await click('[aria-label="包含我的批注"]');
  await click(".rr-clips .rr-share footer input");
  const clipMd=await download(".rr-clips .rr-share footer .rr-primary","md");
  assert(clipMd.toString("utf8").includes("The solvent changed")&&!clipMd.toString("utf8").includes("测量口径"));
  await wait(()=>run(()=>!document.querySelector(".rr-clips .rr-share")),"clipping export");
  await click('[aria-label="关闭文献工作台"]');
  await selectText("We examined",1);
  await click('[aria-label="保存到项目摘录"]');await has(".pdf-open-clip");await click(".pdf-open-clip");
  await wait(()=>run(()=>document.querySelectorAll(".rr-clip-line").length===2),"two different clips");
  await snapshot("clips-list",1260,820);
  await byText(".rr-clip-reader button","在 PDF 中查看");await has(".pdf-trail-controls");
  await click('[aria-label="下一条原文"]');
  await wait(()=>run(()=>document.querySelector(".pdf-trail-locate")?.title.includes("The solvent changed")),"second original from list");
  await byText(".pdf-trail-back","返回摘录");
  await wait(()=>run(()=>document.querySelector(".rr-clip-reader")?.innerText.includes("注意核对")),"returned to active clipping");
  await click('[aria-label="关闭文献工作台"]');
  await selectText("The solvent changed",1);
  console.log("PASS project selection clipping, annotation, duplicate handling, PDF resume, verified Markdown, notes excluded");
  assert.equal(calls.length,0);
  const beforeCard=await run(()=>document.querySelector(".pdf-reader__workspace").clientWidth);
  await click('[aria-label="翻译选段"]');
  await has(".rc-answer");
  assert.equal(await run(()=>document.querySelector(".pdf-reader__workspace").clientWidth),beforeCard);
  assert.equal(storedSelections.length,1);
  assert(storedSelections[0].startsWith("The solvent changed")&&!storedSelections[0].includes("Comparing two"));
  await snapshot("translation",1480,948);
  assert(await run(()=>{
    const card=document.querySelector('.reading-companion[data-mode=fragment]').getBoundingClientRect();
    const source=[...document.querySelectorAll('.pdf-reader__text-layer span')].find(s=>s.textContent.startsWith("The solvent changed")).getBoundingClientRect();
    return card.top>=source.bottom || card.bottom<=source.top || card.left>=source.right || card.right<=source.left;
  }),"selection translation leaves the selected sentence visible");
  await byText(".rc-quick button","解释这一段");
  await wait(()=>run(()=>document.querySelector(".rc-answer")?.innerText.includes("区分了")),"explanation");
  await input('[aria-label="选段问题"]',"这里的选择性与响应是同一指标吗？");
  await click('[aria-label="发送选段问题"]');
  await wait(()=>run(()=>document.querySelector(".rc-answer")?.innerText.includes("具体测量方法")),"reader question");
  await snapshot("question",1480,948);
  await byText(".rc-answer button","追加到笔记");
  await wait(()=>run(async()=>(await window.illuminate.library.load()).papers.some(p=>p.notes.includes("具体测量方法"))),"saved selection");
  await click(".rc-location");
  await has('.pdf-reader__passage.is-current');
  assert.match(await run(()=>document.querySelector(".pdf-source-status").innerText),/已定位|匹配 \d+ 处/);
  await click('[aria-label="关闭原句定位"]');
  await byText('.rc-tabs button',"双语阅读");
  await jump(2);
  assert.equal(calls.length,3,"no translation on navigation");
  await byText(".rc-intro button","翻译本页");
  await has(".rc-pair");
  await wait(()=>run(()=>document.querySelector(".rc-paragraphs")?.innerText.includes("82%")),"aligned segment");
  await snapshot("bilingual",1510,933);
  await byText(".rc-bar button","逐段对照");
  await run(()=>[...document.querySelectorAll(".rc-pair")].find(b=>b.innerText.includes("82%")).click());
  await has('[data-page-number="2"] .pdf-reader__passage.is-current');
  await snapshot("bilingual-focus",1510,933);
  const billed=calls.length;
  await jump(3);assert.equal(calls.length,billed,"no auto-send of next page");
  await jump(2);await has(".rc-pair");assert.equal(calls.length,billed,"no repeated translation");
  await snapshot("bilingual-small",1024,740,"dark");
  await layout(".reading-companion",".rc-head",".pdf-reading-deck");
  await jump(3);badResult=true;
  await byText(".rc-intro button","翻译本页");await has(".rc-alert");
  assert.match(await run(()=>document.querySelector(".rc-alert").textContent),/缺失|重复/);
  delayNext=true;await byText(".rc-intro button","翻译本页");
  await byText(".rc-status button","停止");
  await delay(1500);
  assert(cancels.some(s=>s===calls.at(-1).scope));
  assert(!(await run(()=>document.body.innerText.includes("LATE_READING_RESPONSE"))));
  await click('[aria-label="关闭阅读助手"]');
  await snapshot("reader-restored",1450,906);
  await open();await click(row(8));
  await has('.pdf-reader__canvas');await click('button[aria-label="双语阅读"]');
  await wait(()=>run(()=>document.querySelector(".rc-intro")?.textContent.includes("没有文字层")),"no text layer");
  await click('[aria-label="关闭阅读助手"]');
  console.log("PASS selection translation, explain, ask, notes, quote highlighting, per-page bilingual reading, cache, cancellation, invalid replies and scan fallback");
  let paid=0;
  const prompts=[];
  const getFragment=(sources,index)=>sources.find(s=>s.page===2&&s.text.includes(measured[index]));
  mock("ai:generate",async(_,system,messages,max,req,format,scope)=>{
    const prompt=JSON.parse(messages[0].content);
    assert.match(scope,/^desk-/);
    assert.equal(format,"json");
    const body=JSON.stringify(prompt);
    assert(!body.includes("UNSELECTED")&&!body.includes("private notes"));
    prompts.push(prompt);paid++;
    if(system.includes("多文献联合阅读助手")){
      assert(!Object.hasOwn(prompt,"previousQuestion"),"local question must not be sent");
      const evidence=[0,1].map(i=>{
        const source=getFragment(prompt.sources,i);assert(source,"prompt missing source "+i);
        return {id:source.id,page:2,quote:measured[i]};
      });
      return JSON.stringify({claims:[
        {topic:"对比",text:"两篇文献分别报告了 82% 和 68% 的产率。溶剂与温度不同，不能只把差异归因于催化剂。",evidence},
        {topic:"方法",text:"两组数据采用不同溶剂。",evidence},
        {topic:"发现",text:"不受支持的 99.91% 产率。",evidence:[evidence[0]]},
        {topic:"发现",text:"伪造引文",evidence:[{...evidence[0],id:"outside"}]},
      ]});
    }
    if(system.includes("科研参数对照摘录员")){
      const i=measured.findIndex((_,i)=>getFragment(prompt.sources,i));
      if (i<0 || (i===2)!==(prompt.type==="计算参数"))return JSON.stringify({rows:[]});
      const source=getFragment(prompt.sources,i);
      const values=[
        {"反应物":"Sample A","催化剂":"Blue-1","溶剂":"ethanol","温度":"35 C","时间":"2 h","产率":"82%","选择性":"95%","转化率":"99.91%"},
        {"反应物":"Sample B","催化剂":"Green-2","溶剂":"water","温度":"40 C","时间":"3 h","产率":"68%","选择性":"91%"},
        {"软件":"VASP","泛函":"PBE","截断能":"450 eV","k 点":"3 x 3 x 1"}
      ][i];
      return JSON.stringify({rows:[{id:source.id,quote:measured[i],values},
        {id:"invented",quote:"Fake text",values}]});
    }
    throw Error("Unexpected task");
  });
  const tab=label=>byText(".rr-tabs button",label);
  const finished=()=>wait(()=>run(()=>!document.querySelector(".rr-working")&&
    !document.querySelector(".rr-tabs button:disabled")),"task complete");
  await open();
  for(const i of [0,1,2,8])await click(selected(i));
  await tab("联合阅读");
  await snapshot("joint-start",1420,900);
  await byText(".rr-kind button","查找原文");
  await input('[aria-label="文献问题"]',"产率");
  await byText(".rr-question button","查找");await has(".rr-excerpt");await finished();
  assert.equal(paid,0);
  assert.match(await run(()=>document.querySelector(".rr-article").innerText),/82%/);
  await byText(".rr-kind button","联合问答");
  await input('[aria-label="文献问题"]',"比较这些文献的催化剂、溶剂和产率，结论能否直接对比？");
  await byText(".rr-question button","提问");await has(".rr-claim");await finished();
  assert.equal(paid,1);
  const answer=await run(()=>document.querySelector(".rr-article").innerText);
  assert.match(answer,/82%/);assert.match(answer,/68%/);
  assert(!answer.includes("99.91")&&!answer.includes("伪造引文"));
  assert.equal(await run(()=>document.querySelectorAll(".rr-claim").length),2);
  await snapshot("joint-answer",1420,900);
  await layout(room,'.rr-joint','.rr-question','.rr-article .rr-proof');
  await click(".rr-claim .rr-proof button");
  await has('[data-page-number="2"] .pdf-reader__passage.is-current');
  await snapshot("source-highlight",1410,900);
  await has('.pdf-trail-controls');
  assert.match(await run(()=>document.querySelector(".pdf-trail-controls").innerText),/1 \/ 2/);
  await click('[aria-label="下一条原文"]');
  await wait(()=>run(()=>document.querySelector(".pdf-trail-locate")?.title?.includes("Sample B")&&
    !!document.querySelector('[data-page-number="2"] .pdf-reader__passage.is-current')),"second quote of a two-source answer");
  await snapshot("proof-next",1050,740);
  await layout(".pdf-source-status");
  await byText(".pdf-trail-back","返回联合阅读");
  await has(room);await has('.rr-claim .rr-proof[data-resumed="true"]');
  assert.equal(paid,1);
  await has(".rr-claim");
  await byText(".rr-work-head button","保存到项目");await has(".rr-done");
  await byText(".rr-doc-title button","导出");await has('.rr-share');
  assert(await run(()=>document.querySelector(".rr-share .rr-primary").disabled));
  await click(".rr-share footer input");
  const md=await download(".rr-share .rr-primary","md");
  assert(md.toString("utf8").includes(measured[1]));
  assert(!md.toString("utf8").includes("99.91"));
  console.log("PASS local bilingual query without model, grounded joint answer, unsupported claims excluded, verified page and Markdown");
  await finished();
  await tab("数据对照");await snapshot("compare-setup",1420,900);
  await click(".rr-plan-actions .rr-primary");await has(".rr-data-table");await finished();
  const values=await run(()=>document.querySelector(".rr-data-table").innerText);
  assert(values.includes("Blue-1")&&values.includes("68%")&&!values.includes("99.91"));
  assert.equal(paid,4,"only the three readable papers should be sent");
  assert.equal(await run(()=>document.querySelectorAll(".rr-data-table tbody tr").length),2);
  await snapshot("compare-table",1460,910);
  await click(".rr-data-table tbody button");await has(".rr-detail[open]");
  await input('[aria-label="核对 温度"]',"35 °C");
  await click('[aria-label="关闭核对"]');
  await byText(".rr-detail .rr-batch button","继续核对");
  assert.equal(await run(()=>document.querySelector('[aria-label="核对 温度"]').value),"35 °C");
  await byText(".rr-detail footer button","确认此行");await has(".rr-detail .rr-error");
  await input('[aria-label="核对说明"]',"单位标记已复核，原句保留。");
  await snapshot("review-row",1400,920);
  await byText(".rr-detail footer button","确认此行");
  assert.match(await run(()=>document.querySelector(".rr-data-table").innerText),/已核对/);
  await byText(".rr-view-mode button","图示");await has(".rr-series-track");
  await wait(()=>run(()=>document.querySelectorAll(".rr-series-row").length===2),"chart source count");
  assert.match(await run(()=>document.querySelector(".rr-chart").innerText),/82%/);
  await snapshot("comparison-plot",1370,860);
  await layout(room,".rr-result-bar",".rr-chart-plot",".rr-series-row");
  await choose('[aria-label="图示排序"]',"asc");
  assert.match(await run(()=>document.querySelector(".rr-series-row").innerText),/68%/);
  await click(".rr-series-row");
  await has(".rr-detail[open]");
  assert.match(await run(()=>document.querySelector(".rr-detail blockquote").innerText),/Sample B/);
  await click('[aria-label="关闭核对"]');
  await choose('[aria-label="要比较的指标"]',JSON.stringify(["时间","h"]));
  await snapshot("comparison-hours",1030,720,"dark");
  await layout(room,".rr-result-bar",".rr-series-row",".rr-chart-plot");
  await byText(".rr-view-mode button","表格");
  assert.equal(paid,4);
  console.log("PASS single-unit chart, source identity after sorting, exact values, no extra generation");
  await byText(".rr-work-head button","保存到项目");await has(".rr-done");
  await byText(".rr-result-bar button","导出 Excel");await has('[aria-label="已核对导出范围"]');
  await click(".rr-result-bar input[type=checkbox]");
  assert.equal(await run(()=>document.querySelectorAll(".rr-data-table tbody tr").length),1);
  await snapshot("excel-review",1450,900,"dark");
  await click('[aria-label="已核对导出范围"]');
  const xlsx=await download('.rr-results footer .rr-primary',"xlsx");await finished();
  const book=XLSX.read(xlsx,{type:"buffer"});
  const data=JSON.stringify(book.Sheets);
  assert(data.includes("35 °C")&&data.includes("35 C")&&data.includes("82%"));
  assert(!data.includes("99.91")&&!data.includes("UNSELECTED")&&!data.includes("68%"));
  assert.equal(book.SheetNames.length,6);
  const numbers=XLSX.utils.sheet_to_json(book.Sheets["数值明细"],{header:1});
  assert.deepEqual(numbers.find(row=>row[1]==="产率").slice(2,5),[82,"%","82%"]);
  assert.deepEqual(numbers.find(row=>row[1]==="温度").slice(2,5),[35,"°C","35 °C"]);
  assert(!data.includes(titles[1])&&!data.includes(titles[8]),"omitted papers are not included in a filtered export");
  if(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR){
    const dir=process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    await writeFile(join(dir,"合成演示-文献对照.xlsx"),xlsx);
    await writeFile(join(dir,"合成演示-联合阅读.md"),md);
  }
  await click('[aria-label="关闭文献工作台"]');
  await reload();await has(".paper-row");await open();
  await click('[aria-label="已存记录"]');await has(".rr-open-record");
  assert.equal(await run(()=>document.querySelectorAll(".rr-open-record").length),2);
  await click(".rr-open-record");await has(".rr-data-table");
  assert.match(await run(()=>document.querySelector(".rr-data-table tbody").innerText),/35 °C/);
  assert.equal(paid,4);
  await byText(".rr-result-bar button","调整字段");
  await byText(".rr-presets button","计算参数");
  await click(".rr-plan-actions .rr-primary");
  await byText(".rr-plan-actions button","确认重新提取 · 4 篇");
  await wait(()=>run(()=>document.querySelector(".rr-data-table")?.innerText.includes("450 eV")),"calculation parameters");
  await finished();
  await snapshot("calc-results",1070,750);
  await layout(room,".rr-head",".rr-work-head",".rr-result-bar");
  assert.equal(paid,7);
  console.log("PASS citations for two independent reactions, computational settings, scan handling, row correction and actual Excel readback, saved records after restart");
  const {fresh,send,done}=env;
  await click('[aria-label="关闭文献工作台"]');
  await fresh();
  await send("打开文献工作台");await done(1);
  await has(room);
  await tab("文献管理");
  if (await run(()=>!!document.querySelector(".rr-paper-table tbody input:checked")))await byText(".rr-actions button","清空");
  await click(selected(0));await click(selected(1));
  await click('[aria-label="关闭文献工作台"]');
  await send("帮我对比已选文献使用的催化剂、温度和产率，整理成 Excel");await done(2);
  await has(".conversation-message:last-child .reading-launch button");
  await snapshot("chat-compare",1410,900);
  assert.equal(paid,7);
  await click(".conversation-message:last-child .reading-launch button");await has(room);
  await wait(()=>run(()=>document.querySelector(".rr-plan-actions")?.innerText.includes("2 篇")),"selected papers retained");
  assert.match(await run(()=>document.querySelector('[aria-label="提取重点"]').value),/催化剂/);
  await click(".rr-plan-actions .rr-primary");
  await has(".rr-data-table");await finished();
  assert.equal(paid,9);
  await byText(".rr-work-head button","保存到项目");await has(".rr-done");
  await click('[aria-label="关闭文献工作台"]');
  await wait(()=>run(()=>document.querySelector(".conversation-message:last-child .reading-launch")?.innerText.includes("已保存")),"result linked back to conversation");
  await click(".conversation-message:last-child .reading-launch button");
  await has(room);await has(".rr-data-table");
  await wait(()=>run(()=>document.querySelector(".rr-data-table").innerText.includes("82%")),"restored table");
  assert.equal(paid,9);
  await click(".rr-data-table tbody button");await has(".rr-detail[open]");
  await click(".rr-detail .rr-link");
  await has('[data-page-number="2"] .pdf-reader__passage.is-current');
  await click('[aria-label="下一条原文"]');
  await wait(()=>run(()=>document.querySelector(".pdf-trail-locate")?.title?.includes("Sample B")&&
    !!document.querySelector('[data-page-number="2"] .pdf-reader__passage.is-current')),"table second original");
  await byText(".pdf-trail-back","返回对照表");
  await has(room);await has(".rr-detail[open]");
  assert.match(await run(()=>document.querySelector(".rr-detail blockquote").innerText),/Sample B/);
  await click('[aria-label="关闭核对"]');
  await click('[aria-label="关闭文献工作台"]');
  assert.equal(paid,9);
  console.log("PASS moving between PDF sources and returning to the exact result or review row without new requests");
  if(await run(()=>!!document.querySelector('.workspace-assistant-toggle[aria-expanded="false"]')))
    await click('.workspace-assistant-toggle[aria-expanded="false"]');
  await has(".workspace-ai-dock-composer-form textarea");
  await send("帮我联合阅读已选论文，比较它们使用的方法",true);
  await has(".workspace-ai-dock-message .reading-launch");
  await click(".workspace-ai-dock-message .reading-launch button");await has(room);
  await wait(()=>run(()=>document.querySelector('[aria-label="文献问题"]')?.value.includes("使用的方法")),"side assistant handoff");
  assert.equal(paid,9);
  await click('[aria-label="关闭文献工作台"]');
  await send("打开双语阅读",true);
  await has('[aria-label="双语与选段阅读"]');
  assert.equal(paid,9);
  console.log("PASS main chat scope, explicitly saved record reopened without repeating model calls, right assistant reading and bilingual handoff");
  const extras=[];
  mock("ai:generate",async()=>{extras.push("unexpected");throw Error("No automatic analysis permitted");});
  await fresh();
  await send("在我的文献库里语义搜索 DFT");await done(1);await has(room);
  await has('.rr-smart-toggle[aria-pressed="true"]');await has(row(0));
  assert.equal(await run(()=>document.querySelector('[aria-label="筛选本地文献"]').value),"DFT");
  if(await run(()=>!!document.querySelector(".rr-paper-table tbody input:checked")))await byText(".rr-actions button","清空");
  await click('[aria-label="全选筛选结果"]');
  await click('[aria-label="关闭文献工作台"]');
  await send("请给我勾选的论文推荐标签");await done(2);
  await has(".rr-smart[open]");
  assert.equal(await run(()=>document.querySelectorAll(".rr-smart-titles span").length),3);
  await click('[aria-label="关闭智能分类"]');
  await input('[aria-label="筛选本地文献"]',"");
  await click(selected(4));
  await run(()=>window.localStorage.setItem("illuminate.knowledge.auto-generate","true"));
  await click('[aria-label="查看所选文献图谱"]');
  await has('[data-graph-canvas][data-node-count="6"][data-edge-count="5"]');
  await has(".knowledge-progress button");
  await delay(540);
  const scopedPapers=async()=>{
    await click(".citation-graph-controls button:first-child");await has(".citation-folder-paper");
    const titlesInGraph=await run(()=>[...document.querySelectorAll(".citation-folder-paper")]
      .filter(el=>el.querySelector("input:checked")).map(el=>el.innerText));
    assert.equal(titlesInGraph.length,4,"selected library subset must survive lazy mounting");
    for(const i of [0,1,2,4])assert(titlesInGraph.some(text=>text.includes(titles[i])),"wrong graph selection at "+i);
    await click('[aria-label="关闭文献选择"]');
  };
  await scopedPapers();
  assert.deepEqual(extras,[]);
  await click('.citation-graph-controls button[aria-label="分析摘要"]');
  await has('.graph-terms summary');
  await click('.graph-terms summary');
  await click('[aria-label="归一 DFT"]');
  assert.equal(await run(()=>document.querySelector("[data-graph-canvas]").dataset.nodeCount),"6");
  await choose('[aria-label="DFT 归一名称"]',"DFT");
  await snapshot("term-review",1420,905);
  await layout(".knowledge-analysis-panel",".graph-terms");
  await click(".graph-term-apply");
  await has('[data-graph-canvas][data-node-count="5"][data-edge-count="4"]');
  const pickDFT=()=>run(()=>{
    const node=[...document.querySelectorAll(".knowledge-analysis-chip")].find(e=>e.querySelector("span")?.textContent==="DFT");
    node?.click();return !!node;
  });
  assert(await pickDFT());
  await has('[aria-label="概念来源"]');
  assert.equal(await run(()=>document.querySelectorAll('[aria-label="概念来源"] button').length),3);
  await snapshot("merged-terms",1360,890);
  await input('[aria-label="知识网络"] input[type=search]',"密度泛函理论");
  await has('[data-graph-canvas][data-node-count="5"]');
  await input('[aria-label="知识网络"] input[type=search]',"");
  await click('.citation-graph-controls button[aria-label="分析摘要"]');
  await click('.graph-terms summary');
  await byText(".graph-term-controls button","恢复原名");
  await has('[data-graph-canvas][data-node-count="6"][data-edge-count="5"]');
  assert.deepEqual(await run(async()=> (await window.illuminate.library.load()).papers.filter(p=>
    p.analysis?.concepts.some(c=>c.name==="密度泛函理论")).map(p=>p.id)),[ids[0]]);
  assert.deepEqual(extras,[]);
  console.log("PASS chat topic search, tag dialog, voluntary graph merge, original alias search, three sources, reversible edges, no automatic model calls");
  const globalFind=async term=>{
    await click('.sidebar-find [aria-label="搜索对话和工具"]');await has(".quick-find[open]");
    await byText(".quick-find nav button","文献");
    if(term)await input('.quick-find input',term);
  };
  await globalFind("DFT");
  await wait(()=>run(()=>document.querySelectorAll('.quick-find [data-kind="文献"]').length===3),"global title and concept results");
  await snapshot("search-papers",1280,820);
  await layout(".quick-find",".quick-find-panel",".quick-find [role=listbox]");
  await input(".quick-find input","10.9999/illuminate.demo.1");
  await has('.quick-find [data-kind="文献"]');
  await run(()=>document.querySelector(".quick-find input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));
  await has(".pdf-reader__canvas");
  await click('[aria-label="查看与复制题录"]');await has("dialog.preview-reference[open]");
  assert.equal(await run(()=>document.querySelector(".preview-reference h3").textContent),titles[1]);
  assert.match(await run(()=>document.querySelector(".preview-reference__doi").textContent),/10\.9999\/illuminate\.demo\.1$/);
  await click('[aria-label="关闭题录"]');
  await globalFind("催化剂");
  await has('.quick-find [data-kind="记录"]');
  await click('.quick-find [data-kind="记录"]');await has(room);
  await wait(()=>run(()=>!!document.querySelector(".reading-room[open] .rr-claim,.reading-room[open] .rr-data-table")),
    "saved project record from quick find");
  assert.deepEqual(extras,[]);
  console.log("PASS global library search, keyboard DOI navigation and saved reading without AI");
  await click('[aria-label="关闭文献工作台"]');
  await fresh();await send("打开本项目的摘录夹");await done(1);
  await has(".rr-clip-reader");
  await input('[aria-label="筛选摘录"]',"测量口径");
  await has(".rr-clip-reader");
  await snapshot("clipping-dark",1070,725,"dark");await layout(room,'.rr-clips-bar','.rr-clip-reader','.rr-clips-body');
  await byText(".rr-clip-reader footer button","移除摘录");
  await byText(".rr-clip-reader footer button","取消");
  await byText(".rr-clip-reader footer button","移除摘录");
  await byText(".rr-clip-reader footer button","确认移除");
  await wait(()=>run(()=>document.querySelector(".rr-clips")?.innerText.includes("未找到匹配的摘录")),"explicit delete current clipping");
  await input('[aria-label="筛选摘录"]',"");
  assert.equal(await run(()=>document.querySelectorAll(".rr-clip-line").length),1);
  assert.match(await run(()=>document.querySelector(".rr-clip-reader blockquote").innerText),/We examined/);
  assert.equal(await run(async()=>(await window.illuminate.library.load()).papers.length),9);
  assert.deepEqual(extras,[]);
  console.log("PASS saved clipping via chat after restart, note filter and targeted removal retaining the source PDF");
  await byText(".rr-clips-bar button","返回");
  await tab("文献管理");
  if(await run(()=>!!document.querySelector(".rr-paper-table tbody input:checked")))await byText(".rr-actions button","清空");
  const originalFolder=()=>run(async id=>(await window.illuminate.library.load()).papers.find(p=>p.id===id).folderID,ids[7]);
  const original=await originalFolder();
  await click(selected(7));await click('[aria-label="关闭文献工作台"]');
  await send("把选中的论文关联到当前项目");await done(2);await has(".rr-link-target");
  assert(!await run(()=>!!document.querySelector(".rr-paper-table .rr-pinned")));
  assert.equal(await run(()=>document.querySelectorAll(".rr-paper-table tbody tr").length),1);
  await snapshot("direct-link",1330,835);
  await byText(".rr-batch button","关联 1 篇");
  await has(".rr-paper-table .rr-pinned");
  await click('[aria-label="关闭文献工作台"]');
  await reload();await fresh();
  await send("打开当前项目的文献库");await done(1);await has(room);
  await has(row(7));
  assert(!await run(q=>!!document.querySelector(q),row(2)),"duplicate DOI must not include another local paper");
  assert.equal(await originalFolder(),original);
  await click('[aria-label="关闭文献工作台"]');
  await click('button[aria-label="项目"]');await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]',"独立文献项目");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await click('.rail-add-chat[aria-label="在独立文献项目中新建对话"]');await has(".conversation-start");
  await send("打开本项目的文献库");await done(1);await has(room);
  assert(!await run(q=>!!document.querySelector(q),row(7)),"explicit links do not bleed into newly created project");
  await click('[aria-label="项目摘录"]');
  await wait(()=>run(()=>document.querySelector(".rr-clips")?.innerText.includes("还没有摘录")),"project clip boundary");
  await click('[aria-label="关闭文献工作台"]');
  await choose(".window-chat-project select","default-workspace");await has(".conversation-start");
  await send("打开本项目的文献库");await done(1);await has(room);await has(row(7));
  if(await run(()=>!!document.querySelector(".rr-paper-table tbody input:checked")))await byText(".rr-actions button","清空");
  await click(selected(7));await byText(".rr-actions button","关联");await byText(".rr-batch button","取消单篇关联 · 1 篇");
  await wait(()=>run(q=>!document.querySelector(q),row(7)),"unlink only the chosen project reference");
  assert.equal(await originalFolder(),original);
  assert.deepEqual(extras,[]);
  console.log("PASS real project link and unlink, cross-project isolation, duplicates excluded, no changes to original folders");
}
