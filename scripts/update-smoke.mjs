// A synthetic release exercises the production renderer. No downloads or real installation here.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
export async function updateChecks({run,mock,click,wait,has,win}) {
  const snapshot=async name=>{
    if(!process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR)return;
    await pause(400);
    await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,name+".png"),(await win.webContents.capturePage()).toPNG());
  };
  const press=(selector,code,opts={})=>run((selector,code,opts)=>{
    const node=document.querySelector(selector);node.focus?.();
    node.dispatchEvent(new KeyboardEvent("keydown",{key:code,code,bubbles:true,cancelable:true,...opts}));
  },selector,code,opts);
  const byLabel=async text=>assert(await run(text=>{
    const b=Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===text&&b.checkVisibility());
    b?.click();return !!b;
  },text),text);
  await pause(400);
  assert(!await run(()=>!!document.querySelector(".sidebar-update,.sidebar kbd,.voice-trigger-kbd")));
  await click(".sidebar-footer button");await byLabel("快捷键");await has(".shortcut-key");
  await snapshot("shortcuts");
  const rebind=async(id,code,extra)=>{
    const sel='[data-action="'+id+'"] .shortcut-key';await click(sel);await press(sel,code,extra);
  };
  await rebind("settings","KeyK",{ctrlKey:true});
  await has(".shortcut-error");
  await press('[data-action="settings"] .shortcut-key',"Escape");
  await rebind("settings","F9");
  await rebind("search","KeyJ",{ctrlKey:true,shiftKey:true});
  await rebind("voice","KeyY",{ctrlKey:true,altKey:true});
  await click(".settings-footer button[type=submit]");
  await wait(()=>run(()=>!document.querySelector(".settings-dialog")),"saved");
  await new Promise(resolve=>{win.webContents.once("did-finish-load",resolve);win.webContents.reload()});
  await has('.voice-trigger-button[data-binding="Ctrl+Alt+KeyY"]');
  await pause(400);
  await press("body","KeyK",{ctrlKey:true});
  await pause(180);assert(!await run(()=>!!document.querySelector(".quick-find")));
  await press("body","KeyJ",{ctrlKey:true,shiftKey:true});await has(".quick-find");
  await run(()=>document.querySelector(".quick-find").dispatchEvent(new Event("cancel",{cancelable:true})));
  await wait(()=>run(()=>!document.querySelector(".quick-find")),"quick find closed");
  await press("body","F9");await has(".settings-dialog");await byLabel("快捷键");
  await byLabel("全部还原");await click(".settings-footer button[type=submit]");
  await has('.voice-trigger-button[data-binding="Space"]');
  console.log("PASS no labels, duplicate rejected, single and chord remap, persistence, reset");
  let status={phase:"latest",autoCheck:true,channel:"alpha",kind:"portable"};
  const emit=(patch)=>{status={...status,...patch};win.webContents.send("update:changed",status,false);};
  const events=[];
  let finishInstall;
  const installResponse=new Promise(resolve=>{finishInstall=resolve;});
  mock("update:action",async(_event,action)=>{
    events.push(action);
    if(action==="install")return installResponse;
    if(action==="download")emit({phase:"downloading",progress:42});
    if(action==="cancel")emit({phase:"available",progress:undefined});
    return status;
  });
  emit({phase:"latest"});await pause(120);assert(!await run(()=>!!document.querySelector(".sidebar-update")));
  emit({phase:"available",version:"0.19.3-alpha",bytes:440401920,notes:"测试更新 · 仅用于界面验证"});
  await has(".sidebar-update");await snapshot("update-button");
  await click(".sidebar-update");await has(".software-update");await snapshot("update-panel");
  await byLabel("下载更新");await has(".software-update progress");
  assert.equal(await run(()=>document.querySelector(".software-update progress").value),42);
  await snapshot("update-progress");
  await byLabel("取消下载");await wait(()=>run(()=>!document.querySelector("progress")),"cancel");
  await byLabel("下载更新");await has("progress");
  emit({phase:"ready",progress:100});await wait(()=>run(()=>document.querySelector(".sidebar-update").textContent.includes("重启")),"ready");
  await byLabel("重启并更新");await wait(async()=>events.includes("install"),"install action sent");
  const stale={...status};
  emit({phase:"latest",version:undefined});await wait(()=>run(()=>!document.querySelector(".sidebar-update")),"badge removed");
  finishInstall(stale);
  await pause(350);
  assert(!await run(()=>!!document.querySelector(".sidebar-update")),"Delayed install acknowledgement must not restore the old badge");
  assert.deepEqual(events,["download","cancel","download","install"]);
  console.log("PASS conditional update badge, details, progress, cancel, ready and explicit restart request");
}
