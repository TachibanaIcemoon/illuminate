import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export async function chatChecks(env) {
  const {run, mock, has, click, done, wait, win, input, send} = env;
  const field = ".conversation-composer textarea";
  const draft = () => run(q => document.querySelector(q).value, field);
  const reload = async () => {
    await new Promise(resolve => { win.webContents.once("did-finish-load", resolve); win.webContents.reload(); });
    await has(".sidebar-new-conversation button:enabled");
    if (!await run(q=>!!document.querySelector(q),field)) await click(".sidebar-new-conversation button:enabled");
    await has(field);
    await pause(350);
  };
  if (process.argv.includes("--tool-audit")) {
    const {audit} = await import("./chat-tools-audit.mjs");
    return audit(env);
  }
  if (process.argv.includes("--test-dictation")) {
    assert(process.argv.includes("--use-fake-device-for-media-stream"));
    assert(process.argv.some(arg => arg.startsWith("--use-file-for-fake-audio-capture=")));
    // Use a simulated foreground for this invisible test window only. The
    // isolated profile runs with Chromium's file input, never a real device.
    // The actual foreground and sender checks are covered by voice-input.test.
    if(!win.webContents.isFocused()) {
      win.webContents.isFocused=()=>true;
      console.log("Using foreground simulation for the hidden test window");
    }
    await pause(160);
    const mic = ".conversation-composer .voice-input";
    const picture=async name=>{
      if(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR)
        await writeFile(join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR,name+".png"),(await win.webContents.capturePage()).toPNG());
    };
    const local=await run(()=>window.illuminate.voice.localAvailable());
    const key = (type, code) => run((q, type, code) => {
      const el = document.querySelector(q);
      el.focus();
      el.dispatchEvent(new KeyboardEvent(type,{code,key:code,bubbles:true,cancelable:true}));
    }, field, type, code);
    await has(mic + ' button[data-binding="Space"]');
    await run(q=>document.querySelector(q).focus(),field);
    const dispatch=async(type)=>run((q,type)=>{
      const node=document.querySelector(q);
      node.focus();
      node.dispatchEvent(new KeyboardEvent(type,{code:"Space",key:" ",bubbles:true,cancelable:true}));
    },field,type);
    await dispatch("keydown");await dispatch("keyup");await pause(360);
    assert(!await run(()=>!!document.querySelector('[data-phase=listening]')));
    await dispatch("keydown");
    await has(mic+"[data-phase=listening] .voice-meter");
    await pause(1100);
    await dispatch("keyup");
    await wait(async()=>!!(await draft()),"default space key transcribes");
    assert.equal(await run(()=>document.querySelectorAll(".conversation-message").length),0);
    console.log("PASS default Space tap, hold to transcribe and no auto send");
    await input(field,"");
    await click(".sidebar-new-conversation button:enabled");
    await click(".sidebar-footer button");
    await click('.settings-tabs button:has(svg) + button');
    await has(".voice-preference select");
    await run(()=>document.querySelector(".voice-preference").scrollIntoView({block:"center"}));
    await pause(300);await picture("voice-settings");
    await click(".voice-preference [aria-pressed]");
    await run(() => document.querySelector(".voice-preference [aria-pressed]")
      .dispatchEvent(new KeyboardEvent("keydown",{code:"F9",key:"F9",bubbles:true,cancelable:true})));
    await click(".settings-footer button[type=submit]");
    await reload();
    await has(mic + " button[data-binding=F9]");
    // Bind a real conversation before testing a switch. The scratch
    // composer intentionally moves its text into the first conversation.
    await click(".sidebar-new-conversation button:enabled");
    await input(field,"前后");
    await has(".rail-chat");
    await run(q => document.querySelector(q).setSelectionRange(1,1),field);
    await key("keydown","F9"); await key("keyup","F9"); await pause(450);
    assert.equal(await draft(),"前后");
    await has(mic+"[data-phase=listening] .voice-meter");
    assert.equal(await run(q=>document.querySelector(q+" button").dataset.engine,mic),local?"sensevoice":"windows");
    const listening = async () => {
      await has(mic+" [role=status]");
      await wait(async () => {
        const msg = await run(q=>document.querySelector(q+" [role=status]")?.textContent,mic);
        if (msg && !/准备|正在听/.test(msg)) throw Error(msg);
        return msg?.includes("正在听");
      },"microphone ready");
    };
    await listening();
    await picture("voice-active");
    await key("keydown","Escape"); await pause(400);
    assert.equal(await draft(),"前后");
    await key("keydown","F9"); await listening();
    await pause(2800);
    await key("keyup","F9");
    await wait(async () => {
      const error = await run(q=>document.querySelector(q+" [data-error=true]")?.textContent,mic);
      if (error) throw Error(error);
      return (await draft()) !== "前后";
    },"voice transcript");
    const spoken = await draft();
    assert.match(spoken,/^前.+后$/);
    console.log("PASS voice: fake device, "+(local?"SenseVoice":"Windows")+" recognition, insert at caret, tap, Esc, saved F9", spoken);
    await picture("voice-transcribed");
    assert.equal(await run(()=>document.querySelectorAll(".conversation-message").length),0);
    await key("keydown","F9"); await listening();
    await click(".sidebar-new-conversation button:enabled");
    await key("keyup","F9"); await pause(900);
    assert.equal(await draft(),"");
    console.log("PASS session switch cancelled capture");

    // Isolated app profile only. Intercept the speech request before it reaches the network.
    const { app, session } = await import("electron");
    assert.equal(app.getPath("userData"), env.directory);
    const transport = session.fromPartition("illuminate-ai", {cache:false});
    transport.webRequest.onBeforeRequest((_details, reply) => reply({ cancel:true }));
    const requests = [];
    let aborted = false;
    Object.defineProperty(transport, "fetch", { configurable:true, value:async (url, options) => {
      requests.push({url, options});
      if (requests.length === 2) {
        await new Promise(resolve => options.signal.addEventListener("abort", () => {
          aborted = true;
          resolve();
        }, {once:true}));
      }
      return Response.json({text:"比较 HPLC 封面机，5.76 min。",duration_ms:500});
    } });
    await run(() => window.illuminate.credentials.write("deepseek","qa-speech-only"));
    const pickEngine = async (engine) => {
      await click(".sidebar-footer button");
      await click('.settings-tabs button:has(svg) + button');
    await has(".voice-preference select");
      await run(value => {
        const select = document.querySelector(".voice-preference select");
        select.value = value;
        select.dispatchEvent(new Event("change", {bubbles:true}));
      }, engine);
      await pause(180);
      if (engine === "deepseek") assert.match(await run(()=>document.querySelector(".voice-preference").innerText),/上传.*计费/);
      await click(".settings-footer button[type=submit]");
      await reload();
      await has(mic+' button[data-engine="'+engine+'"]');
    };
    await pickEngine("deepseek");
    await input(field, "QA-007 ");
    await key("keydown","F9"); await listening(); await pause(450);
    await key("keydown","Escape"); await key("keyup","F9"); await pause(220);
    assert.equal(requests.length,0);
    await key("keydown","F9"); await listening(); await pause(550);
    await key("keyup","F9");
    await has(mic+" .voice-term");
    assert.equal(requests.length,1);
    assert.equal(requests[0].url, "https://api.deepseek.com/v1/tools/asr");
    assert.equal(requests[0].options.headers.authorization,"Bearer qa-speech-only");
    assert.deepEqual([...requests[0].options.body.keys()],["file"]);
    assert.equal(requests[0].options.body.get("file").type,"audio/wav");
    assert.equal(await draft(),"QA-007 比较 HPLC 封面机，5.76 min。");
    await click(mic+" .voice-term button:first-child");
    const corrected = await draft();
    assert.equal(corrected,"QA-007 比较 HPLC 峰面积，5.76 min。");
    assert.equal(await run(()=>document.querySelectorAll(".conversation-message").length),0);
    await key("keydown","F9"); await listening(); await pause(500); await key("keyup","F9");
    await wait(()=>requests.length===2,"mock transcription started");
    await key("keydown","Escape");
    await wait(()=>aborted,"cloud cancellation");
    assert.equal(await draft(),corrected);
    await pickEngine("windows");
    if(local){
      await pickEngine("sensevoice");
      await click(mic+" .voice-trigger-button");
      await listening();await pause(2100);
      await click(mic+" .voice-trigger-button");
      await has(mic+"[data-phase=done]");
      assert.equal(requests.length,2,"a local recording cannot use the cloud");
      assert.equal(await run(()=>document.querySelectorAll(".conversation-message").length),0);
      console.log("PASS clicking twice starts and ends a real local recording, no network or send");
    }
    console.log("PASS DeepSeek simulation, engine reload, WAV, no automatic edit or send, opt-in correction, cancellation, back to local");
    return;
  }
  mock("ai:generate", async () => "QA reply");
  await send("一条测试消息"); await done(1);
  await input(field,"未发送的草稿");
  const edit = ".sidebar-recent .folder-edit";
  const editor = 'dialog[aria-labelledby="conversation-editor-title"]';
  const submit = editor+" button[type=submit]";
  const action = async n => { await click(edit); await click("#chat-actions:popover-open button:nth-child("+n+")"); };
  await action(1);
  await input(editor+" input","验收会话");
  await click(submit);
  const row = '.sidebar-recent [aria-label="验收会话"]';
  await has(row);
  if (!await run(()=>document.querySelector('button[aria-label="创建项目"]'))) await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  const projectEditor = 'dialog[aria-labelledby="project-editor-title"]';
  await input(projectEditor+" input[required]", "QA-project");
  await click(projectEditor+" button[type=submit]");
  await click('button[aria-label="最近"]');
  await has(row);
  await click(row);
  await action(2);
  assert.equal(await run(q=>document.querySelector(q+" select").selectedOptions[0].textContent,editor),"QA-project");
  await click(submit);
  await reload();
  await click(row);
  await done(1);
  assert.equal(await draft(),"未发送的草稿");
  assert.match(await run(q=>document.querySelector(q).title,row),/QA-project/);
  assert.equal(await run(q=>document.querySelectorAll(q).length,row),1);
  await action(3);
  await click(editor+" button[type=button]");
  await has(row);
  await action(3);
  await click(submit);
  await reload();
  assert.equal(await run(q=>document.querySelectorAll(q).length,row),0);
  console.log("PASS rename, project move, draft & messages after restart, cancel, delete after restart");
}
