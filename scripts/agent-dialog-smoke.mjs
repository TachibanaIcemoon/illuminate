// Real renderer, local parsers, calculation engines, persistence and output views.
// Network/model/queue responses below are fixtures, not a connectivity check.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const file = fileURLToPath(import.meta.url);
const root = resolve(dirname(file), "..");

if (process.env.ILLUMINATE_DIALOG_QA === "child") {
  void desktop().catch(error => {
    console.error(error);
    require("electron").app.exit(1);
  });
} else {
  const tmp = await realpath(tmpdir());
  const profile = await mkdtemp(join(tmp, "illuminate-chat-test-"));
  const flag = process.argv.indexOf("--asar");
  try {
    const target = flag < 0 ? root : await realpath(process.argv[flag + 1]);
    const previousFlag=process.argv.indexOf("--previous-asar");
    if(process.argv.includes("--reading-upgrade"))assert(previousFlag>=0,"Supply a verified local v0.21.2-alpha app.asar");
    if(process.argv.includes("--study-upgrade"))assert(previousFlag>=0,"Supply --previous-asar followed by a trusted local v0.20.0-alpha app.asar");
    const baseline=previousFlag<0?undefined:await realpath(process.argv[previousFlag+1]);
    if(baseline)assert.equal(basename(baseline),"app.asar");
    const env = { ...process.env, ILLUMINATE_DIALOG_QA:"child", ILLUMINATE_QA_PROFILE:profile, ILLUMINATE_QA_APP:target };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const name of ["OPENAI_API_KEY","ANTHROPIC_API_KEY","DEEPSEEK_API_KEY","ILLUMINATE_DEEPSEEK_API_KEY"]) delete env[name];
    const large = process.argv.includes("--large");
    const workspace = process.argv.includes("--workspace");
    const sample = process.argv.indexOf("--voice-sample");
    const launch=async(reopen=false,restartCalc=false)=>{
      const child = spawn(require("electron"), [file, "--user-data-dir="+profile, "--enable-automation",
        ...(restartCalc?["--reopen-calculator"]:baseline?[reopen?"--upgrade-check":"--upgrade-prepare"]:reopen?[process.argv.includes("--harness")?"--reopen-harness":process.argv.includes("--task-recovery")?"--resume-task":"--account-reopen"]:[]),
        ...(process.argv.includes("--plain-tools")?["--tool-audit","--plain-tools"]:[]),
        ...(sample > 0 ? ["--mute-audio","--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture="+await realpath(process.argv[sample+1]), "--test-dictation"] : []),
        ...["--formulation","--deep-research","--web-literature","--extensions","--planner","--context","--runtime","--tools-migration","--studio","--personal","--harness","--task-recovery","--continuity","--updates","--history","--tool-audit","--natural-audit","--journey","--sections","--hplc-feedback"].filter(x=>process.argv.includes(x)),
        ...["--launchpad","--calculator-interaction","--calculator-sources","--calculator","--edge-panels","--reading-room","--reading-scale","--reading-http","--reading-upgrade","--concept-graph","--desk","--large","--workspace","--draw","--papers"].filter(x=>process.argv.includes(x))], {
        cwd:root, env:baseline&&!reopen?{...env,ILLUMINATE_QA_APP:baseline}:env, windowsHide:true, stdio:"inherit", timeout:large||process.argv.includes("--calculator")||process.argv.includes("--reading-room")||process.argv.includes("--continuity")||process.argv.includes("--natural-audit")||process.argv.includes("--tool-audit")||process.argv.includes("--plain-tools")?240_000:115_000,
      });
      const status = await new Promise((res,rej) => { child.once("error",rej); child.once("close",res); });
      assert.equal(status,0,"Conversation checks failed");
    };
    await launch();
    if(baseline||process.argv.includes("--runtime")||process.argv.includes("--personal")||process.argv.includes("--harness")||process.argv.includes("--task-recovery"))await launch(true);
    if(process.argv.includes("--calculator"))await launch(true,true);
  } finally {
    assert.equal(await realpath(profile),profile);
    assert.equal(dirname(profile),tmp);
    assert.match(basename(profile),/^illuminate-chat-test-[a-zA-Z0-9]+$/);
    await rm(profile,{recursive:true,maxRetries:8,retryDelay:200});
  }
}

async function desktop() {
  const {app,ipcMain,dialog}=require("electron");
  const directory=process.env.ILLUMINATE_QA_PROFILE;
  const target=process.env.ILLUMINATE_QA_APP;
  let win;
  const errors=[];
  for (const name of ["appData","userData","sessionData","crashDumps"]) app.setPath(name,directory);
  app.setAppPath(target);
  app.setAppLogsPath(directory);
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  // This harness keeps the compositor active for PDF.js even when the test window is occluded.
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("force-device-scale-factor","1");
  if(process.argv.includes("--runtime")||process.argv.includes("--tools-migration")||process.argv.includes("--studio")||process.argv.includes("--personal")||process.argv.includes("--harness")||process.argv.includes("--launchpad")||process.argv.includes("--calculator-interaction")||process.argv.includes("--calculator-sources")||process.argv.includes("--calculator")||process.argv.includes("--edge-panels")||process.argv.includes("--concept-graph")||process.argv.includes("--reading-scale")||process.argv.includes("--reading-room")||process.argv.includes("--reading-upgrade")){
    app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
  }
  dialog.showErrorBox=title=>{errors.push(title);};
  app.on("browser-window-created",(_,w)=>{
    if(win&&process.argv.includes("--studio")){w.setSkipTaskbar(true);w.setOpacity(0);return;}
    if(win && (process.argv.includes("--web-literature"))){
      w.setSkipTaskbar(true); w.setOpacity(0); return;
    }
    win=w;
    // Keep the compositor running while testing real resize and disclosure transitions.
    w.setSkipTaskbar(true);
    w.setOpacity(0);
    w.show=()=>w.showInactive();
    w.setContentSize(1390,850);
    w.webContents.setBackgroundThrottling(false);
    w.webContents.beginFrameSubscription(false,()=>{});
    w.webContents.on("console-message",details=>{
      if(details.level==="error" || details.level===3)errors.push(details.message.slice(0,160));
    });
  });

  const wait=async(check,label)=>{
    const deadline=Date.now()+(process.argv.includes("--large")?60_000:(process.argv.includes("--calculator")||process.argv.includes("--harness"))?28_000:13_000);
    do { if (await check()) return;await pause(40); } while(Date.now()<deadline);
    throw new Error("Timeout: "+label);
  };
  const run=(fn,...args)=>win.webContents.executeJavaScript("("+String(fn)+")(..."+JSON.stringify(args)+")",true);
  const has=s=>wait(()=>run(q=>!!document.querySelector(q),s),s);
  const click=async s=>{await has(s);await run(q=>document.querySelector(q).click(),s);await pause(125);};
  const input=async(s,text)=>{await has(s);await run((q,v)=>{
    const el=document.querySelector(q);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,v);
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },s,text);await pause(65);};
  const send=async(text,dock=false)=>{
    if (dock && await run(()=>!!document.querySelector('[data-edge-trigger="assistant"][aria-expanded="false"]'))) {
      await click('[data-edge-trigger="assistant"]');
    }
    const scope=dock?".workspace-ai-dock-composer-form":".conversation-composer form";
    await input(scope+" textarea",text);await click(scope+" button[type=submit]:enabled");
  };
  const done=n=>wait(()=>run(n=>document.querySelectorAll(".conversation-message").length===n*2 &&
    !document.querySelector(".research-response-status"),n),"chat turn "+n);
  const drop=async files=>{
    await run(files=>{
      const dataTransfer=new DataTransfer();
      for(const [name,body] of files)dataTransfer.items.add(new File([body],name));
      document.querySelector(".research-assistant-workspace").dispatchEvent(new DragEvent("drop",{dataTransfer,bubbles:true,cancelable:true}));
    },files);
  };
  const fresh=async()=>{
    if(await run(()=>!!document.querySelector('[data-edge-trigger=navigation][aria-expanded=false]')))await click('[data-edge-trigger=navigation]');
    await click(".sidebar-new-conversation button:enabled");await has(".conversation-start");await pause(100);
  };
  await import(pathToFileURL(join(target,"dist-electron/electron/main.js")).href);
  await app.whenReady();
  await wait(()=>win && win.webContents.getURL().startsWith("file:")&&!win.webContents.isLoadingMainFrame(),"main frame");
  await has(".sidebar-new-conversation button:enabled");
  await has(".conversation-composer textarea");

  const openedArticles=[];
  const mock=(name,handler)=>{ipcMain.removeHandler(name);ipcMain.handle(name,handler);};
  if(process.argv.includes("--runtime")||process.argv.includes("--tools-migration")||process.argv.includes("--studio")||process.argv.includes("--personal")||process.argv.includes("--harness")){
    const harnessChecks=process.argv.includes("--formulation")?(await import("./formulation-smoke.mjs")).formulationChecks:process.argv.includes("--deep-research")?(await import("./deep-research-smoke.mjs")).deepChecks:process.argv.includes("--web-literature")?(await import("./web-literature-smoke.mjs")).webChecks:process.argv.includes("--extensions")?(await import("./extensions-smoke.mjs")).extensionChecks:process.argv.includes("--planner")?(await import("./planner-smoke.mjs")).plannerChecks:process.argv.includes("--context")?(await import("./context-smoke.mjs")).contextChecks:process.argv.includes("--runtime")?(await import("./runtime-smoke.mjs")).runtimeChecks:process.argv.includes("--tools-migration")?(await import("./studio-smoke.mjs")).migrationChecks:process.argv.includes("--studio")?(await import("./studio-smoke.mjs")).studioChecks:process.argv.includes("--personal")?(await import("./personal-smoke.mjs")).personalChecks:(await import("./harness-smoke.mjs")).harnessChecks;
    try{
      await harnessChecks({run,mock,has,click,done,fresh,wait,win,input,send,drop,dialog,directory});
      assert.deepEqual(errors,[]);
      win.destroy();app.exit(0);return;
    }catch(error){
      console.error(errors,await run(()=>document.body.innerText.slice(-950)));
      throw error;
    }
  }
  if(process.argv.includes("--desk")){
    const {deskChecks}=await import("./desk-smoke.mjs");
    try{
      await deskChecks({run,mock,has,click,done,fresh,wait,win,input,send,directory,dialog});
      assert.deepEqual(errors,[]);
      win.destroy();app.exit(0);return;
    }catch(error){
      console.error(errors,await run(()=>document.body.innerText.slice(-900)));
      throw error;
    }
  }
  if (["--launchpad","--calculator-interaction","--calculator-sources","--calculator","--edge-panels","--reading-room","--reading-scale","--reading-http","--concept-graph","--upgrade-prepare","--upgrade-check","--task-recovery","--continuity","--journey","--sections"].some(flag=>process.argv.includes(flag))) {
    const {desktopChecks} = await import("./desktop-workflows.mjs");
    try{
      await desktopChecks({app,run,mock,has,click,done,fresh,wait,win,target,directory,dialog,input,send,drop});
      assert.deepEqual(errors,[]);
      win.destroy();app.exit(0);return;
    }catch(error){
      console.error(errors,await run(()=>document.body.innerText.slice(-1100)));
      throw error;
    }
  }
  if (process.argv.includes("--updates")) {
    const {updateChecks}=await import("./update-smoke.mjs");
    await updateChecks({run,mock,click,wait,has,win,input});
    assert.deepEqual(errors,[]);
    win.destroy(); app.exit(0); return;
  }
  if (process.argv.includes("--natural-audit")) {
    const {auditNaturalSkills}=await import("./natural-skills-smoke.mjs");
    try {
      await auditNaturalSkills({run,mock,click,has,done,wait,send,fresh,directory,dialog});
      assert.deepEqual(errors,[]);
      win.destroy();
      app.exit(0);
      return;
    } catch(error) {
      console.error(errors,await run(()=>document.body.innerText.slice(-530)));
      throw error;
    }
  }
  if (process.argv.includes("--history") || process.argv.includes("--test-dictation") || process.argv.includes("--tool-audit")) {
    const { chatChecks } = await import("./chat-management-smoke.mjs");
    try {
      await chatChecks({run, mock, has, click, done, fresh, wait, win, target, directory, dialog, input, send, drop});
      if (process.argv.includes("--tool-audit")) {
        await has(".pdf-reader,.pdf-viewer,.reader-main,.pdf-toolbar");
        assert.deepEqual(errors, []);
        app.quit(); // Run normal before-quit cleanup for OCR and native workers.
        return;
      }
      assert.deepEqual(errors, []);
      win.destroy();
      app.exit(0);
      return;
    } catch (error) {
      console.error(errors, await run(() => document.body.innerText.slice(-650)));
      throw error;
    }
  }
  if (process.argv.includes("--papers")) {
    const {paperChecks}=await import("./paper-dialog-smoke.mjs");
    try {
      await paperChecks({run,mock,has,click,done,fresh,wait,win,target,send});
      assert.deepEqual(errors,[]);
      win.destroy();app.exit(0);return;
    } catch(error) {
      console.error(await run(()=>document.body.innerText.slice(-1150)));
      throw error;
    }
  }
  if (process.argv.includes("--draw")) {
    const {drawingChecks}=await import("./drawing-dialog-smoke.mjs");
    try {
      await drawingChecks({run,mock,has,click,done,fresh,wait,win,target,send});
      assert.deepEqual(errors,[]);
      win.destroy();
      app.exit(0);
      return;
    } catch(error) {
      console.error(await run(()=>document.body.innerText.slice(-620)));
      throw error;
    }
  }
  if (process.argv.includes("--workspace")) {
    const {workspaceChecks}=await import("./workspace-smoke.mjs");
    try {
      await workspaceChecks({run,mock,has,click,done,fresh,wait,win,target,directory,dialog,input,send});
      assert.deepEqual(errors,[]);
      win.destroy();
      app.exit(0);
      return;
    } catch(error) {
      console.error(await run(()=>document.body.innerText.slice(-1100)));
      throw error;
    }
  }
  if (process.argv.includes("--large")) {
    const {largeAttachments} = await import("./large-attachments.mjs");
    try {
      await largeAttachments({run,mock,has,click,done,fresh,wait,win,target});
      assert.deepEqual(errors,[]);
      win.destroy();
      app.exit(0);
      return;
    } catch (error) {
      console.error(await run(()=>document.body.innerText.slice(-650)));
      throw error;
    }
  }
  const records=["Fixture 1 · QxDialogue","Fixture 2 · QxDialogue"].map((title,i)=>({
    id:"record-"+i,title,year:2023,doi:"10.9999/fixture"+i,abstract:"Synthetic UI test abstract.",sources:["fixture"],
  }));
  mock("literature:search",async()=>({records,sourcesUsed:["fixture"]}));
  mock("literature:verify-dois",async()=>({found:[],lookupFailed:[],notFound:[]}));
  mock("research:search",async()=>[]);
  mock("literature:open-article",async(_,request)=>{openedArticles.push(request);});
  mock("ai:generate",async(_,system,messages)=>{
    if(system.includes("spectrum_agent")) {
      if(!messages[0].content.includes("Raman.csv")) throw Error("Spectrum calculation receipt was not forwarded");
      return JSON.stringify({summary:"样例数据已复核",findings:["已接收本地计算结果"],limitations:[]});
    }
    if(system.includes("用户当前请求：请让独立谱图智能体复核")) {
      if(messages.at(-1).content.includes("工具 spectrum_interpretation 返回实际结果") &&
          messages.at(-1).content.includes("样例数据已复核"))return "谱图回执检查完成";
      return JSON.stringify({action:"tool",tool:"spectrum_interpretation",arguments:{}});
    }
    if(system.includes("已打开的绑定轨迹") && messages.some(m=>m.content.includes("追踪原子 12"))) {
      if(messages.at(-1).content.includes("工具 analyze_molecule 返回实际结果")) return "轨迹显示已更新";
      return JSON.stringify({action:"tool",tool:"analyze_molecule",arguments:{
        mode:"view",frame:2,track:[12],select:[12],labels:"serial",repeat:[2,2,1],cutoff:1.9,
      }});
    }
    if(system.includes("选择一个工具处理"))
      return JSON.stringify({tool:"analyze_data",arguments:{x:"Time",ys:["Yield"],kind:"scatter",fit:true}});
    if(system.includes("意图路由"))return JSON.stringify({kind:"answer"});
    if(system.includes("光谱工具"))
      return JSON.stringify({tool:"configure_spectrum",arguments:{settings:{normalization:"maximum",integrationLower:110,integrationUpper:125}}});
    if(system.includes("研究助理")){
      const plan=JSON.parse(messages[0].content);
      return JSON.stringify({summary:"测试草案",steps:["复核材料","设置对照","记录结果"],pending:[],findings:[],
        ranking:plan.sources.map((s,i)=>({source:s.source,relevance:i===1?"direct":"related",reason:"测试依据"})),
        proposal:{baseline:"基线",controls:"对照",readout:"读数",decision:"复验指标"}});
    }
    return "自动化测试响应";
  });

  // The toolbox is independent of search, navigation width and workspace selection.
  const snapshot = async name => {
    const folder = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    await pause(240);
    if (!folder) return;
    await writeFile(join(folder, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const frame = () => run(() => {
    const box = selector => {
      const {x, y, width, height} = document.querySelector(selector).getBoundingClientRect();
      return [x, y, width, height];
    };
    return [".sidebar", ".sidebar-new-conversation button", ".sidebar-find button", ".toolbox-trigger"].map(box);
  });
  const toggle = ".toolbox-trigger";
  const pickTool = async id => {
    const selector = '.sidebar-tools [data-tool="' + id + '"]';
    await run(q => document.querySelector(q).scrollIntoView({block:"nearest"}), selector);
    assert(await run(q => {
      const btn = document.querySelector(q);
      const {x,y,width,height} = btn.getBoundingClientRect();
      return !btn.closest("[inert]") && btn.contains(document.elementFromPoint(x + width/2, y + height/2));
    }, selector), "visible tool: " + id);
    await click(selector);
  };
  await pause(300);
  const initialFrame = await frame();
  await snapshot("chat");
  await click(toggle);
  await has('.toolbox-trigger[aria-expanded="true"]');
  await pause(340);
  await has("#sidebar-tools[open]");
  await snapshot("tools");
  assert.equal(await run(()=>document.querySelector(".launch-app")?.textContent.trim()),"图形计算器");
  assert.equal(await run(()=>document.querySelectorAll(".launch-app").length),24);
  await input('.launch-search input',"图形计算器");
  assert.equal(await run(()=>document.querySelectorAll(".launch-tile:not([hidden])").length),1);
  await input('.launch-search input',"");await pause(450);
  assert.deepEqual(await frame(), initialFrame);
  assert(await run(() => !document.querySelector(".quick-find") && !!document.querySelector(".conversation-main")));
  const toolIdList = await run(() => Array.from(document.querySelectorAll("#sidebar-tools [data-tool]"), el => el.dataset.tool));
  assert.equal(new Set(toolIdList).size, toolIdList.length);
  assert.deepEqual(toolIdList.slice().sort(),[
    "deepresearch","research","experiment","design","separate","optimization","reaction","literature","preview","knowledge",
    "docx","ocr","calculator","data","spectrum","hplc","draw","model","structure","wavefunction","project","terminal","settings",
  ].sort());
  await pickTool("design");
  await has('[data-testid="guided-design"]');
  await snapshot("guided-design");
  await click(".guide-mode");
  await has('[data-testid="design-workspace"]');
  await snapshot("design");
  const showNavigation=async()=>{
    await has('[data-edge-trigger=navigation][aria-expanded=false]');
    const box=()=>run(()=>{const r=document.querySelector(".workspace-pane").getBoundingClientRect();return [r.x,r.width];});
    const closed=await box();
    await click('[data-edge-trigger=navigation]');await pause(290);
    const [start,width]=await box();
    assert(start>closed[0]+200 && width<closed[1]-200,"main view makes room for navigation");
    assert.equal((await frame())[0][2],initialFrame[0][2]);
    assert.equal(await run(()=>document.querySelector(".sidebar").inert),false);
  };
  await showNavigation();
  await click(toggle);await pause(380);
  assert(await run(() => !!document.querySelector('[data-tool=design][aria-current=page]') &&
    !document.querySelector('.sidebar-level2-group[data-open=true]') && !document.querySelector(".quick-find")));
  await click('[data-skill-toggle="experiment"]');
  await has('[data-skill-id="experiment"][data-open=true]');
  await pause(300);
  assert(await run(() => !!document.querySelector('[data-testid="design-workspace"]') &&
    !document.querySelector('[data-subpage-id=workflow]').closest("[inert]")));
  await click('.launch-subpages:not([hidden]) [aria-label="收起子页面"]');
  await pause(350);
  await pickTool("hplc");
  await has(".hplc-workspace");
  await showNavigation();
  await click(toggle);await click(".launch-close");
  await has("#sidebar-tools[inert]");
  await pause(260);await snapshot("hplc");
  assert(await run(() => document.querySelector("#sidebar-tools").getBoundingClientRect().height === 0));
  await run(() => {
    const trigger = document.querySelector(".toolbox-trigger");
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowDown", bubbles:true, cancelable:true}));
  });
  await wait(() => run(() => !!document.activeElement?.dataset.tool), "keyboard opens the list and focuses a tool");
  await run(() => document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}),
  ));
  await has("#sidebar-tools[inert]");
  assert(await run(() => document.activeElement === document.querySelector(".toolbox-trigger")));
  await click(".sidebar-find button:first-child");
  await has(".quick-find[open]");
  await snapshot("search");
  await run(() => document.querySelector(".quick-find").dispatchEvent(new Event("cancel", {cancelable:true})));
  await fresh();
  win.setContentSize(1030, 736);
  await has('.illuminate-shell[data-navigation="compact"]');
  await wait(async () => (await frame())[0][2] === 58, "compact rail settled");
  const narrowFrame = await frame();
  await click(toggle);
  await has("#sidebar-tools[open]");await pause(370);
  await snapshot("compact");
  await click('[data-skill-toggle="experiment"]');
  await pause(300);
  assert(await run(() => document.querySelector('[data-subpage-id="workflow"]')?.checkVisibility({visibilityProperty:true})));
  assert.deepEqual(await frame(), narrowFrame);
  await snapshot("tool-pages");
  const dimensions=await run(()=>{
    const panel=document.querySelector("#sidebar-tools").getBoundingClientRect();
    return [panel.width,panel.height,innerWidth,innerHeight];
  });
  assert.deepEqual(dimensions.slice(0,2),dimensions.slice(2));
  await click('.launch-subpages:not([hidden]) [aria-label="收起子页面"]');
  await pause(390);
  await pickTool("data");
  await has(".workspace-scientific");
  assert(await run(()=>document.querySelector(".sidebar").inert && !!document.querySelector("[data-edge-trigger=navigation]")));
  assert(await run(() => !document.querySelector("#sidebar-tools[open]")));
  await fresh();
  win.setContentSize(1390, 850);
  await has('.illuminate-shell[data-navigation="expanded"]');
  await wait(async () => (await frame())[0][2] === initialFrame[0][2], "expanded rail settled");
  assert.deepEqual(await frame(), initialFrame);
  console.log("PASS",toolIdList.length,"tools, independent search, design and HPLC, stable wide and compact sidebar");

  await run(()=>window.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,key:"k",cancelable:true})));
  await input(".quick-find input","HPLC");
  assert.match(await run(()=>document.querySelector('.quick-find [aria-selected=true]').textContent),/HPLC 批量分析/);
  await run(()=>document.querySelector(".quick-find").dispatchEvent(new Event("cancel",{cancelable:true})));
  await pause(120);
  await drop([["数据.csv","Temperature,Time,Yield\n20,1,31\n25,2,45\n30,3,51\n35,4,56\n40,5,41"]]);
  await done(1);
  await has(".output-card button");
  assert.match(await run(()=>document.querySelector(".output-card").innerText),/44\.8/);
  await click(".output-card button");
  await has(".numeric-main");
  await click('[data-edge-trigger=assistant][aria-expanded=false]');
  await has(".workspace-ai-dock-composer-form");
  await wait(()=>run(()=>document.querySelector(".numeric-title")?.textContent==="数据.csv"),"bound CSV");
  await send("横轴换成 Time，纵轴用 Yield，改成散点图并做线性拟合",true);
  await wait(()=>run(()=>document.querySelector(".numeric-main")?.innerText.includes("OLS") &&
    document.querySelectorAll(".workspace-ai-dock .output-card").length===2 &&
    document.querySelector(".numeric-main")?.innerText.includes("35.5")),"live chart");
  await click(".window-detail");
  await click('[data-edge-trigger=shelf]');
  await pause(330);
  assert(await run(()=>document.querySelector(".numeric-library").checkVisibility({visibilityProperty:true})));
  await snapshot("data-list");
  await click('.numeric-library .numeric-record button:first-child');
  await has(".tool-shelf[inert]");
  await click(".window-return");
  await done(2);
  console.log("PASS drop CSV, fit, right-side edit, same conversation and tool controls");

  await fresh();
  await send("我想研究 QxDialogue 反应，目标产物是 X，温度 20–40 °C，时间 1–3 h，检索文献并设计实验。");
  await done(1);
  await has(".study-proposal");
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix tbody tr").length),0);
  await snapshot("brief");
  await click(".study-sources summary");
  await click(".paper-number input");
  assert.equal(openedArticles.length,0);
  await click(".study-paper a");
  assert.deepEqual(openedArticles.map(i=>i.doi),["10.9999/fixture1"]);
  await click(".screening-edit .primary-button:enabled");
  await done(2);
  await has(".study-matrix");
  assert.equal(await run(()=>document.querySelectorAll(".study-matrix tbody tr").length),4);
  await snapshot("matrix");
  await send("R1-01 产率 32%，R1-02 产率 51%，R1-03 产率 48%，R1-04 产率 65%");
  await done(3);
  await has(".journey-opt");
  assert(!await run(()=>document.querySelector(".conversation-message:last-child").innerText.includes("R2-01")));
  await click(".journey-opt .primary-button:enabled");
  await done(4);
  await click(".conversation-message:last-child .result-tile");
  await has(".research-result .round-results");
  await send("R2-01 产率 71%，R2-02 产率 68%，继续优化。",true);
  await wait(()=>run(()=>document.querySelector(".research-result")?.innerText.includes("R3-01")),"round 3");
  assert.match(await run(()=>document.querySelector(".research-result").innerText),/71%/);
  await snapshot("rounds");
  await click(".result-back");await done(5);
  await win.loadFile(join(target,"dist","index.html")); await done(5);
  assert.match(await run(()=>document.querySelector(".conversation-message:last-child").innerText),/R3-01/);
  console.log("PASS ranked literature, selected article opens via school browser, plan, two rounds and reload");

  await fresh();
  await drop([["Raman.csv","Wavenumber,Absorbance\n100,0.1\n105,0.25\n110,0.3\n115,0.89\n120,0.4\n125,0.3\n130,0.18\n135,0.13\n140,0.08\n145,0.04\n150,0.05"]]);
  await done(1);await click(".output-card button");await has(".numeric-main");
  await wait(()=>run(()=>document.querySelector(".numeric-main")?.innerText.includes("积分范围")),"spectrum loaded");
  await send("按最大值归一化，对110至125积分",true);
  await wait(()=>run(()=>document.querySelector(".numeric-main")?.innerText.includes("110…125")),"updated spectrum");
  console.log("PASS actual Raman processing and integration");
  await wait(()=>run(()=>!document.querySelector(".research-response-status")),"spectrum update completed");
  await send("/project 请让独立谱图智能体复核",true);
  await wait(()=>run(()=>document.querySelector(".workspace-ai-dock")?.textContent.includes("谱图回执检查完成")),"spectrum agent from general tool loop");
  console.log("PASS spectrum_interpretation routed from chat with local computation and a fixture interpretation");
  await fresh();
  const dump = [0, 1, 2].map(i => [
    "ITEM: TIMESTEP", i * 100, "ITEM: NUMBER OF ATOMS", 3, "ITEM: BOX BOUNDS pp pp ff",
    "0 5", "0 5", "0 10", "ITEM: ATOMS id type x y z", "12 2 1 1 1", "5 1 2 1 1", "40 3 3 2 "+(2+i),
  ].join("\n")).join("\n")+"\n";
  await drop([["trajectory.lammpstrj", dump]]);
  await wait(()=>run(()=>!!document.querySelector(".file-chip, .conversation-message")), "trajectory attachment");
  if(await run(()=>!document.querySelector(".conversation-message"))) await click(".conversation-composer button[type=submit]:enabled");
  await done(1);
  await click(".output-card button");
  await has(".trajectory-annotations");
  await click('[data-edge-trigger=shelf]');
  await pause(350);
  assert(await run(()=>document.querySelector(".molecule-projects").checkVisibility({visibilityProperty:true})));
  assert(await run(()=>{
    const fields=[...document.querySelectorAll(".tool-shelf-body .molecule-projects select")].filter(n=>n.clientHeight);
    return fields.length>1&&fields.every(n=>{
      const style=getComputedStyle(n);
      return n.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)>=parseFloat(style.fontSize)*1.4;
    });
  }),"trajectory list selects leave room for the full label");
  await snapshot("trajectory-shelf");
  await click('[data-edge-trigger=shelf]');
  await click('.traj-tabs [data-panel=period]');
  await has('.molecule-workspace__inspector:not([hidden]) [aria-label="Z 方向复制"]:disabled');
  await send("追踪原子 12，切换到第 2 帧，标注 ID，复制 2×2×1，截断 1.9",true);
  await wait(()=>run(()=>document.querySelector(".workspace-ai-dock")?.innerText.includes("轨迹显示已更新")), "structure tool receipt");
  await has('.molecule-workspace__canvas[data-atoms="12"][data-tracked="12"][data-cells="4"]');
  assert.equal(await run(()=>document.querySelector('[aria-label="跳转帧号"]').value),"2");
  assert(await run(()=>Number(document.querySelector(".trajectory-annotations").dataset.labels)>0));
  await click('.traj-tabs [data-panel=track]');
  await has(".traj-curve svg");
  await click('[aria-label="下一帧"]');
  await has('.molecule-workspace__canvas[data-tracked="12"]');
  console.log("PASS LAMMPS chat handoff, tracking, labels, replication, live dock and frame stepping");
  assert.equal(await run(()=>document.querySelectorAll(".traj-playback-buttons button svg").length),5);
  await click('[aria-label="播放轨迹"]');
  await click('[aria-label="暂停轨迹"]');
  await click('[aria-label="第一帧"]');
  await click('[aria-label="上一帧"]');
  assert.equal(await run(()=>document.querySelector('[aria-label="跳转帧号"]').value),"3");
  await click('.traj-tabs [data-panel=appearance]');
  const setElement=async (type,value)=>{
    const selector='[aria-label="类型 '+type+' 元素映射"]';
    await input(selector,value);
    await run(s=>document.querySelector(s).dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})),selector);
    await pause(80);
  };
  await setElement(1,"c");
  await setElement(3,"pt");
  await click('.traj-tabs [data-panel=bonds]');
  const pairNames=()=>run(()=>[...document.querySelectorAll(".traj-pair select:first-child option")].map(o=>o.textContent));
  assert.deepEqual(await pairNames(),["C","类型 2","Pt"]);
  await input('[aria-label="原子对截断"]',"1.85");
  await click(".trajectory-controls .traj-cta");
  await click('.traj-tabs [data-panel=appearance]');
  await setElement(2,"H");
  await click('.traj-tabs [data-panel=bonds]');
  assert.deepEqual(await pairNames(),["C","H","Pt"]);
  assert.match(await run(()=>document.querySelector(".traj-rule").textContent),/C – H/);
  assert.equal(await run(()=>document.querySelector('[aria-label="原子对截断"]').value),"1.85");
  console.log("PASS playback icons, inline element mapping, mixed type labels and saved pair cutoff");
  await fresh();
  await drop([1,2,3].map(i=>["Test-0"+i+".csv","Sample,RT (min),Peak Area\nTest-0"+i+",1.2,"+i*21]));
  await done(1);
  await click(".conversation-message .hplc-card .primary-button");
  await wait(()=>run(()=>document.querySelectorAll(".hplc-worksheet tbody tr").length===3),"HPLC table");
  await send("把总峰面积画成按样品编号排序的折线图，加一条趋势线",true);
  await has(".hplc-workspace .hplc-chart-scroll svg");
  assert.match(await run(()=>document.querySelector(".hplc-workspace").innerText),/折线图/);
  console.log("PASS 3 HPLC reports, statistics and replot. Model and external calls used fixtures.");
  assert.deepEqual(errors,[]);
  win.destroy();
  app.exit(0);
}
