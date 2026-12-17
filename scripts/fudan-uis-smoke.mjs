// Exercise the real main-process routing, secure storage, preload and settings.
// DNS is disabled by the parent harness. Every HTTPS response in each new
// authentication partition is provided in memory. No form leaves the fixture.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join,basename } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export async function installUISFixture(app,directory){
  assert.equal(app.commandLine.getSwitchValue("host-resolver-rules"),"MAP * ~NOTFOUND");
  assert.match(basename(directory),/^illuminate-chat-test-[a-zA-Z0-9]+$/);
  assert.equal(app.getPath("userData"),directory);
  const { safeStorage }=await import("electron");
  const home="https://webvpn.fudan.edu.cn/";
  const entry=home+"login?cas_login=true";
  const local=home+"login";
  const uis="https://id.fudan.edu.cn/authserver/login";
  const landing=home+"portal";
  const legacy={context:"illuminate.school.v1",enabled:true,id:randomUUID(),
    profile:{portal:home,quickJump:true},loginPage:local,username:"sample-student",
    password:randomUUID(),submit:true};
  const file=join(directory,"school-account.v1.bin");
  await writeFile(file,await safeStorage.encryptStringAsync(JSON.stringify(legacy)),{flag:"wx"});

  const visits=[],children=[];
  let fallback=false;
  const html=body=>new Response('<!doctype html><meta charset="utf-8">'+body,{headers:{"content-type":"text/html; charset=UTF-8","cache-control":"no-store"}});
  const form='<form action="/demo" method="post" onsubmit="event.preventDefault();document.body.dataset.tried=1">'+
    '<input type="text" name="username"><input type="password" name="password"><button>登录</button></form>';
  app.on("session-created",partition=>{
    if(partition.isPersistent())return;
    partition.protocol.handle("https",request=>{
      const url=new URL(request.url);
      if(url.pathname==="/favicon.ico")return new Response(null,{status:204});
      visits.push([request.method,url.href]);
      if(request.method!=="GET")return new Response(null,{status:403});
      if(url.href===entry){
        const to=fallback?local:uis+"?service=test";
        return html('<a>CAS统一身份认证登录</a><script>location.replace('+JSON.stringify(to)+')</script>');
      }
      if(url.href===local)return html('<div>统一认证</div><div onclick="document.body.dataset.local=1">账号登录</div>'+form);
      if(url.href===uis+"?service=test")return html("<h1>统一身份认证</h1>"+form);
      if(url.href===landing)return html("<h1>学校门户</h1><p>快速跳转</p><button>退出登录</button>");
      return new Response(null,{status:403});
    });
  });
  app.on("browser-window-created",(_event,child)=>{
    if(child.webContents.session.isPersistent())return;
    const item={child};
    const previous=child.setMenu.bind(child);
    child.setMenu=menu=>{item.menu=menu;return previous(menu);};
    children.push(item);
  });
  return async function verify({run,click,has,byText,wait,snapshot}){
    const state=()=>run(()=>window.illuminate.literature.campusStatus());
    const action=name=>byText(".campus-account-panel button",name);
    async function login(index,expected){
      await wait(()=>children[index]?.menu && !children[index].child.isDestroyed() &&
        children[index].child.webContents.getURL().startsWith(expected) &&
        !children[index].child.webContents.isLoading(),"federated mock login page");
      const {child,menu}=children[index];
      const check=()=>child.webContents.executeJavaScript(
        '({user:!!document.querySelector("input[name=username]")?.value,password:!!document.querySelector("input[type=password]")?.value,submitted:!!document.body.dataset.tried,local:!!document.body.dataset.local,bridge:typeof window.illuminate})');
      const confirm=()=>menu.items[0].click(menu.items[0],child,{});
      return {child,check,confirm};
    }
    const empty={user:false,password:false,submitted:false,local:false,bridge:"undefined"};
    await click(".sidebar-footer button");
    await byText(".settings-tabs button","学校账号");
    await has(".campus-uis-bind");
    await snapshot("uis-migration");
    assert.equal((await state()).account.requiresUISBinding,true);
    assert.equal(visits.length,0);
    await action("手动统一认证");
    const first=await login(0,uis);
    assert.deepEqual(visits.slice(0,2),[["GET",entry],["GET",uis+"?service=test"]]);
    assert.equal(first.child.webContents.getLastWebPreferences().preload,undefined);
    assert.deepEqual(await first.check(),empty);
    first.confirm();
    assert.equal(first.child.isDestroyed(),false,"still on login page");
    assert.equal((await state()).phase,"signing-in");
    await first.child.loadURL(landing);
    first.confirm();
    await wait(async()=> (await state()).phase==="ready","simulated return after manual authentication");
    await has(".campus-uis-bind button:enabled");
    console.log("PASS previous binding uses left CAS with no credential access, no premature confirmation");
    const n=visits.length;
    await action("确认改绑到复旦 UIS");
    await wait(async()=>(await state()).account.loginPage===uis,"explicit local rebind");
    assert.equal(visits.length,n);
    assert.equal((await state()).account.submit,false);
    await snapshot("uis-updated");
    await action("立即登录");
    const second=await login(1,uis);
    await wait(async()=> (await second.check()).password,"prefill only on confirmed UIS page");
    await pause(600);
    assert.deepEqual(await second.check(),{...empty,user:true,password:true});
    await second.child.loadURL(landing);
    await wait(async()=> (await state()).phase==="ready","return from confirmed UIS");
    assert.equal(visits.some(([,u])=>u===local),false);
    console.log("PASS explicit rebind uses exact UIS page with manual submission and returns to WebVPN");
    fallback=true;
    await action("重新登录");
    const third=await login(2,local);
    await pause(650);
    assert.deepEqual(await third.check(),empty);
    third.confirm();
    assert.equal(third.child.isDestroyed(),false);
    await third.child.loadURL(landing);
    third.confirm();
    await has(".campus-account-actions button:enabled");
    assert(visits.every(([method])=>method==="GET"));
    assert.equal(visits.filter(([,u])=>u===entry).length,3);
    await action("更换账号或密码");
    await has(".campus-account-edit");
    const controls=await run(()=>({
      login:document.querySelector('[aria-label="绑定的登录页"]').value,
      submit:document.querySelector(".campus-auto input").checked,
      password:!!document.querySelector(".campus-account-edit input[type=password]").value,
    }));
    assert.deepEqual(controls,{login:uis,submit:false,password:false});
    await snapshot("uis-entry");
    console.log("PASS no local tab selection, no fallback form fill or submit, no outgoing authentication request");
  };
}
