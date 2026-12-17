// Windows only. The two launches share a temporary app profile. No live
// university, developer credential, public publisher or external AI is used.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, readdir, access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import { fixtureSchool } from "./fixture-school.mjs";

export async function testSchoolAccount({app,win,run,wait,has,input,choose,click,byText,snapshot,tools,directory,dialog,mock,send,done,fresh}){
  const reopen=process.argv.includes("--account-reopen");
  const portFile=join(directory,"fixture-port");
  const doc=await PDFDocument.create();doc.addPage().drawText("Campus test PDF");
  const pdf=await doc.save();
  const visits=[],children=[];
  const account={user:"synthetic-learner-257",password:" test-only 模拟 &+$ 73 ",mode:"ok"};
  const server=await fixtureSchool({app,pdf,visits,account,port:reopen?Number(await readFile(portFile,"utf8")):0});
  const site=server.origin;
  const folder=join(directory,"Project");
  const file=join(directory,"school-account.v1.bin");
  const count=path=>visits.filter(p=>p===path).length;
  const state=()=>run(()=>window.illuminate.literature.campusStatus());
  const queue=()=>run(()=>window.illuminate.literature.listDownloads());
  const checkClean=text=>{
    assert(!text.includes(account.password.trim())&&!text.includes(account.user),"test secret escaped protected storage");
  };
  mock("literature:environment",async()=>undefined);
  app.on("browser-window-created",(_e,child)=>{
    if(child===win)return;
    const record={child};
    children.push(record);
    const setMenu=child.setMenu.bind(child);
    child.setMenu=m=>{record.menu=m;return setMenu(m);};
    child.webContents.on("preload-error",(_e,_name,err)=>console.log("QA preload failed",err.name));
  });
  const settings=async()=>{
    await click(".sidebar-footer button");
    await byText(".settings-tabs button","学校账号");
    await has(".campus-account-panel");
  };
  const close=async()=>{await click(".settings-header .icon-button");await wait(()=>run(()=>!document.querySelector(".settings-dialog")),"settings close");};
  const findWindow=async n=>{
    await wait(()=>children.length>n&&!children[n].child.isDestroyed()&&
      !!children[n].menu && !children[n].child.webContents.isLoading() &&
      children[n].child.webContents.getURL().startsWith(site+"/"),"simulated sign-in window");
    return children[n];
  };
  const trigger=async label=>byText(".campus-account-panel button",label);
  const progress=async total=>wait(async()=>{
    const all=await queue();
    return all.length===total && all.every(t=>t.status==="succeeded" && t.useCampus && t.projectStorage==="local");
  },"saved-account downloads "+total);
  const verifyFile=async()=>{
    const bytes=await readFile(file);
    assert(bytes.length>90);
    checkClean(bytes.toString("utf8"));checkClean(bytes.toString("utf16le"));
    checkClean(JSON.stringify(await state()));
    checkClean(await run(()=>JSON.stringify(localStorage)));
    assert.equal(await run(()=>typeof window.illuminate.literature.readCampusAccount),"undefined");
  };
  try{
    if(!reopen){
      await writeFile(portFile,new URL(site).port,{flag:"wx"});
      await mkdir(folder);
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
      await click(".composer-workspace .local-folder-trigger");
      await has(".local-sheet");
      await click(".local-sheet .icon-button[aria-label=关闭]");
      await settings();
      assert.equal((await state()).secureStorage,true);
      await has(".campus-account-edit");
      await snapshot("account-entry");
      await choose('.campus-account-panel [aria-label="学校入口"]',"custom");
      await input('[aria-label="学校入口地址"]',site+"/");
      await trigger("从官网选择");
      const pick=await findWindow(0);
      assert.equal(pick.menu.items[0].label,"选择当前登录页");
      assert.equal(pick.child.webContents.getLastWebPreferences().preload,undefined);
      await wait(()=>pick.child.webContents.getURL().startsWith(site+"/login"),"portal redirected to the sign-in page");
      pick.menu.items[0].click(pick.menu.items[0],pick.child,{});
      await wait(()=>run(s=>document.querySelector('[aria-label="绑定的登录页"]').value===s+"/login",site),"login page without query parameters");
      await input('.campus-account-edit [aria-label="学校账号"]',account.user);
      await input('.campus-account-edit [aria-label="学校密码"]',account.password);
      await click('.campus-account-edit summary');
      await input('[aria-label="学校全文解析地址"]',site+"/full?doi={doi}");
      await trigger("保存并启用");
      await has(".campus-saved-info");
      assert.equal(count("/session"),0,"saving must not submit credentials");
      const status=await state();
      assert.equal(status.phase,"signed-out");
      assert(status.account.enabled&&status.account.submit);
      assert.equal(status.account.usernameHint,"••••57");
      assert.equal(status.account.loginPage,site+"/login");
      await verifyFile();
      await snapshot("account-saved");
      await close();
      console.log("PASS bound only the selected HTTPS address, saved and masked account, encrypted by Windows, no sign-in on save");
      return;
    }

    const initial=await state();
    assert.equal(initial.account.enabled,true);
    assert.equal(initial.phase,"signed-out");
    await verifyFile();
    assert.equal(visits.length,0,"no startup login");
    await tools("literature");
    await byText(".lit-tabs button","全文与 SI");
    await has('.campus-identity input:checked');
    await input('[aria-label="待下载 DOI 列表"]',"10.9999/alpha\n10.9999/beta");
    await run(()=>{for(const el of document.querySelectorAll('section[aria-label="全文与补充材料下载添加"] input[type=checkbox]'))if(el.checked)el.click();});
    await byText(".lit-filter-bar button","通过学校批量下载");
    await progress(2);
    assert.equal(count("/session"),1);
    assert.equal(count("/article.pdf"),2);
    assert.equal(children.length,1);
    assert.equal((await state()).phase,"verified");
    assert.equal((await readdir(join(folder,"论文"))).length,2);
    await snapshot("account-batch");
    console.log("PASS cold app restart, SSO POST once, return to queue, two PDFs in the bound project");

    const records=["光谱数据","数据分析"].map((label,i)=>({
      id:"school-"+i,doi:"10.9999/record"+i,title:"QxStudy · "+label,authors:[],year:2025,
      abstract:"QxStudy measurement methods",sources:["crossref"],supplements:[],
    }));
    mock("literature:search",async()=>({records,sourcesUsed:["crossref"]}));
    mock("literature:verify-dois",async()=>({found:records,lookupFailed:[],notFound:[]}));
    mock("research:search",async()=>[]);
    mock("ai:generate",async(_e,...args)=>{checkClean(JSON.stringify(args));return JSON.stringify({summary:"测试目录",pending:[],findings:[],steps:[]});});
    await fresh();await send("查找 QxStudy 相关文献");await done(1);
    await send("下载以上全部论文到当前项目");await done(2);
    await progress(4);
    assert.equal(count("/session"),1,"reuse the current session across workspaces");
    assert.equal((await readdir(join(folder,"论文"))).length,4);
    checkClean(JSON.stringify(await queue()));
    console.log("PASS chat defaults to the stored account, reuses the session, no account data in model or task payloads");

    await settings();await has(".campus-saved-info");
    await trigger("停用并退出");
    await wait(async()=>!(await state()).account.enabled,"account paused");
    assert.equal((await state()).phase,"signed-out");
    await trigger("启用账号");
    await wait(async()=>(await state()).account.enabled,"account enabled");

    account.mode="widget";
    await trigger("立即登录");
    await wait(async()=>(await state()).phase==="ready","scripted WebVPN sign-in");
    assert.equal(count("/session"),2);
    console.log("PASS one login through the simulated WebVPN script widget with a hidden password reset form");
    await trigger("清除会话");
    await wait(async()=>(await state()).phase==="signed-out","clear widget sign-in");
    for(const mode of ["otp","lateChallenge","moved","external","get","reset","denied"]){
      account.mode=mode;
      const index=children.length,previous=count("/session");
      await trigger("立即登录");
      const opened=await findWindow(index);
      const web=opened.child.webContents;
      assert(web.getLastWebPreferences().sandbox&&web.getLastWebPreferences().contextIsolation&&!web.getLastWebPreferences().nodeIntegration);
      if(mode==="denied")await wait(()=>web.getURL().includes("error=1"),"rejection by test school");
      const challenged=mode==="otp"||mode==="lateChallenge";
      if(challenged)await wait(()=>opened.child.getTitle().includes("已填入"),"user must complete the simulated challenge");
      await pause(700);
      assert.equal(count("/session"),previous+(mode==="denied"?1:0),mode+" must not lead to another submission");
      assert.equal(await web.executeJavaScript("typeof window.illuminate"),"undefined");
      if(!challenged){
        assert.equal(await web.executeJavaScript("!!document.querySelector('input[type=password]')?.value"),false,"password not filled: "+mode);
      }
      opened.child.destroy();
      await has(".campus-account-panel footer .primary-button:enabled");
    }
    assert(!visits.includes("unexpected-data")&&!visits.includes("no-test-session"));
    console.log("PASS verification challenge requires user, changed URL/foreign action/GET do not receive credentials, no password retry");
    await trigger("更换账号或密码");
    await input('.campus-account-edit [aria-label="学校账号"]',account.user);
    await input('.campus-account-edit [aria-label="学校密码"]',account.password);
    await click('.campus-auto input');
    await trigger("保存并启用");
    await has(".campus-saved-info");
    assert.equal((await state()).account.submit,false);
    account.mode="ok";
    const earlier=count("/session"), childCount=children.length;
    await trigger("立即登录");
    const manual=await findWindow(childCount);
    await wait(()=>manual.child.getTitle().includes("已填入"),"fill-only option");
    assert.equal(count("/session"),earlier,"fill only must never submit");
    manual.child.destroy();
    await has(".campus-account-panel footer .primary-button:enabled");
    console.log("PASS changing account and opting out of automatic submit");
    account.mode="portal";
    await trigger("更换账号或密码");
    await input('[aria-label="学校全文解析地址"]',"");
    await click('[aria-label="WebVPN 快速跳转"]:enabled');
    await input('.campus-account-edit [aria-label="学校账号"]',account.user);
    await input('.campus-account-edit [aria-label="学校密码"]',account.password);
    await click('.campus-account-edit > .campus-auto input');
    await trigger("保存并启用");
    await has(".campus-saved-info");
    assert.equal((await state()).account.profile.quickJump,true);
    await close();
    await tools("literature");
    await byText(".lit-tabs button","全文与 SI");
    await input('[aria-label="待下载 DOI 列表"]',"10.9999/portal-one\n10.9999/portal-two");
    await run(()=>{for(const el of document.querySelectorAll('section[aria-label="全文与补充材料下载添加"] input[type=checkbox]'))if(el.checked)el.click();});
    const beforePortal=count("/full"),beforeAuth=count("/session");
    await byText(".lit-filter-bar button","通过学校批量下载");
    await progress(6);
    assert.equal(count("/full"),beforePortal+2);
    assert.equal(count("/session"),beforeAuth+1);
    assert(!visits.includes("unexpected-data")&&!visits.includes("no-test-session"));
    console.log("PASS two portal DOI quick jumps using the school's own form and a single saved-account login");
    await click(".campus-account-link");
    await has(".campus-saved-info");
    await trigger("删除保存的账号");await trigger("确认删除");
    await has(".campus-account-edit");
    assert.equal((await state()).account,undefined);
    await assert.rejects(access(file),{code:"ENOENT"});
    assert.equal((await readdir(join(folder,"论文"))).length,6);
    console.log("PASS pause, resume and forget account, session cleared and six papers preserved");
  }catch(err){
    console.log("QA trace",visits,children.map(({child})=>child.isDestroyed()?"closed":child.getTitle()));
    throw err;
  }finally{server.close();}
}
