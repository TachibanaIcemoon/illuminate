// Invoked via agent-dialog-smoke.mjs --large. This test uses an isolated
// Electron profile and real, synthetic File objects. No research data or API.
import assert from "node:assert/strict";
import {open, stat} from "node:fs/promises";
import {join} from "node:path";

// Exercise Chromium's native, file-backed picker path as well as drag events.
// The harness creates and owns this isolated profile and removes it on exit.
async function pickLongRun(win) {
  const filename = join(process.env.ILLUMINATE_QA_PROFILE, "长轨迹-10002.lammpstrj");
  const handle = await open(filename,"wx");
  try {
    for (let offset=0; offset<10002; offset+=64) {
      const records = Array.from({length:Math.min(64,10002-offset)}, (_,j)=>{
        const i = offset+j;
        return ["ITEM: TIMESTEP", i, "ITEM: NUMBER OF ATOMS", 2, "ITEM: BOX BOUNDS pp pp pp",
          "0 12","0 12","0 12","ITEM: ATOMS id type x y z",
          "1 1 1 1 1".padEnd(13824), ("2 1 2 2 "+(i%10)).padEnd(13824),""].join("\n");
      });
      await handle.writeFile(records.join(""));
    }
  } finally { await handle.close(); }
  const size = (await stat(filename)).size/1048576;
  assert(size>256);
  const dev = win.webContents.debugger;
  dev.attach();
  try {
    const {root} = await dev.sendCommand("DOM.getDocument");
    const {nodeId} = await dev.sendCommand("DOM.querySelector", {
      nodeId:root.nodeId, selector:'.conversation-composer input[aria-label="选择对话附件"]',
    });
    await dev.sendCommand("DOM.setFileInputFiles",{nodeId,files:[filename]});
  } finally { dev.detach(); }
  return size;
}

function attach(kind) {
  const dt = new DataTransfer();
  const add = (parts,name) => dt.items.add(new File(parts,name));
  const dock = kind === "batch";
  if (kind === "single" || dock) {
    const atoms = Array.from({length:192}, (_,i) =>
      [i+1, 1, i%8*2, Math.floor(i/8)%8*2, Math.floor(i/64)*2, ...Array(6).fill("0.0000000000000000")]
        .join(" ").padEnd(dock ? 1440 : 565)).join("\n") + "\n";
    const rows = new Blob([atoms]);
    const frame = i => ["ITEM: TIMESTEP\n"+(i*500)+"\nITEM: NUMBER OF ATOMS\n192\nITEM: BOX BOUNDS pp pp ff\n0 18\n0 18\n0 18\nITEM: ATOMS id type x y z vx vy vz fx fy fz\n", rows];
    if (dock) {
      for (let i = 0; i < 1001; i++) add(frame(i), "chunk-"+i+".dump");
    } else add(Array.from({length:640}, (_,i) => frame(i)).flat(), "synthetic.lammpstrj");
  } else if (kind === "cube") {
    const header = "test\nfield\n1 0 0 0\n128 1 0 0\n128 0 1 0\n128 0 0 1\n1 1 0 0 0\n";
    const block = new Blob([("0.123456789012345678901234567890 ".repeat(8)+"\n").repeat(4096)]);
    add([header,...Array(64).fill(block)], "synthetic.cube");
  } else {
    const block = new Blob([Array.from({length:1024},(_,i)=>(i+","+(100+i)).padEnd(1023)).join("\n")+"\n"]);
    add(["x,y\n", ...Array(65).fill(block)], "synthetic.csv");
  }
  const stats = {count:dt.files.length, MiB:Array.from(dt.files).reduce((n,f)=>n+f.size,0)/1048576};
  if (kind === "cube") {
    const input = document.querySelector('.conversation-composer input[aria-label="选择对话附件"]');
    input.files = dt.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  } else {
    document.querySelector(dock ? ".workspace-ai-dock" : ".research-assistant-workspace")
      .dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true,cancelable:true}));
  }
  return stats;
}

export async function largeAttachments({run,mock,has,click,done,fresh,wait,win,target}) {
  const inputs = [];
  mock("ai:generate", async (_,system,messages)=>{
    inputs.push(JSON.stringify(messages).length);
    return "Synthetic model receipt";
  });
  await run(()=>{
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function() {
      if (this.size > 64*1048576) throw Error("Unbounded full-file read in renderer");
      return read.call(this);
    };
  });
  const sendFile = async scope=>{
    await has(scope+' .file-chip[aria-label="对话附件"]');
    await click(scope+' button[type=submit]:enabled');
  };
  const inspect = async n=>{
    await has('.molecule-workspace__canvas[data-atoms="192"]');
    await wait(()=>run(n=>document.querySelector('[aria-label="当前轨迹帧"]')?.max===String(n-1), n),"trajectory length "+n);
    await click('[aria-label="末帧"]');
    await wait(()=>run(n=>document.querySelector('[aria-label="跳转帧号"]').value===String(n),n),"last frame");
  };
  const one = await run(attach,"single");
  assert(one.MiB>64);
  await sendFile(".conversation-composer");
  await done(1);
  await click(".output-card button");
  await inspect(640);
  console.log("PASS main drop",one,"192 atoms x 640 frames, last frame");
  await click('[data-edge-trigger=assistant][aria-expanded=false]');
  await has(".workspace-ai-dock-composer-form");
  const batch = await run(attach,"batch");
  assert(batch.count>1000 && batch.MiB>256);
  await sendFile(".workspace-ai-dock");
  await wait(()=>run(()=>document.querySelectorAll(".workspace-ai-dock .output-card button").length===2 &&
    !document.querySelector(".research-response-status")),"second result from dock");
  await run(()=>[...document.querySelectorAll(".workspace-ai-dock .output-card button")].at(-1).click());
  await inspect(1001);
  console.log("PASS dock drop",batch,"192 atoms x 1001 frames, last frame");
  await click(".window-return");
  await done(2);
  await win.loadFile(join(target,"dist","index.html"));
  await done(2);
  await click(".output-card button");
  await inspect(640);
  console.log("PASS conversation reload and reopen saved trajectory");
  await fresh();
  const cube = await run(attach,"cube");
  assert(cube.MiB>64);
  await sendFile(".conversation-composer");
  await done(1);
  assert.match(await run(()=>document.querySelector(".output-card")?.textContent ?? ""),/128 × 128 × 128/);
  console.log("PASS picker and wavefunction worker",cube,"128^3 grid");
  await fresh();
  const csv = await run(attach,"csv");
  assert(csv.MiB>64);
  await done(1);
  assert.match(await run(()=>document.querySelector(".output-card")?.textContent ?? ""),/66560 行/);
  console.log("PASS CSV drop",csv,"66560 rows");
  await fresh();
  const size = await pickLongRun(win);
  await sendFile(".conversation-composer");
  await done(1);
  assert.match(await run(()=>document.querySelector(".output-card")?.textContent ?? ""),/自动采样 5002 \/ 10002 帧/);
  await click(".output-card button");
  await has('.molecule-workspace__canvas[data-atoms="2"]');
  await click('[aria-label="末帧"]');
  await wait(()=>run(()=>document.querySelector(".molecule-workspace")?.innerText.includes("10,001")),"source timestep 10001");
  console.log("PASS disk file",size.toFixed(2),"MiB, sampled 5002/10002 frames, original final timestep 10001");
  assert(inputs.length>=5 && inputs.every(n=>n<20000));
  console.log("PASS AI messages (fixture, characters)",inputs);
}
