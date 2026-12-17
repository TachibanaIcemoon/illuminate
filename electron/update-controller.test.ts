import { expect, it, vi } from "vitest";
import { UpdateController } from "./update-controller.js";
import { selectWindowsUpdate, type WindowsUpdateRelease } from "./update-release.js";

const asset={name:"test",bytes:400,url:"https://example.invalid",sha256:"0".repeat(64)};
const release:WindowsUpdateRelease={
  version:"0.19.3-alpha",page:"",notes:"sample",portable:asset,installer:{...asset,bytes:200},
};
const setup=()=>{
  const install=vi.fn(async()=>false);
  const discard=vi.fn(async()=>{});
  const check=vi.fn(async()=>release);
  const prepare=vi.fn(async(_r:WindowsUpdateRelease,progress:(n:number)=>void,_signal:AbortSignal)=>{
    progress(.42);progress(1);return {install,discard};
  });
  const publish=vi.fn();
  const client=new UpdateController({kind:"installer",check,prepare,publish},"alpha");
  return {client,install,discard,check,prepare,publish};
};
it("shows verified downloads only, coalesces checks, and waits for restart confirmation",async()=>{
  const {client,install,discard,check,prepare,publish}=setup();
  client.background();
  await client.action("check");
  expect(check).toHaveBeenCalledOnce();
  expect(client.status()).toMatchObject({phase:"available",bytes:200,notes:"sample"});
  await Promise.all([client.action("download"),client.action("download")]);
  expect(prepare).toHaveBeenCalledOnce();
  expect(install).not.toHaveBeenCalled();
  expect(publish.mock.calls.map(([s])=>s.progress)).toEqual([undefined,undefined,0,42,99,100]);
  expect(client.status().phase).toBe("ready");
  expect(()=>client.preferences("beta",true)).toThrow();
  await client.action("install");
  expect(install).toHaveBeenCalledOnce();
  expect(client.status().phase).toBe("ready");
  await client.action("cancel");
  expect(discard).toHaveBeenCalledOnce();
  client.preferences("stable",false);client.background();
  expect(client.status().version).toBeUndefined();
  expect(check).toHaveBeenCalledOnce();
});
it("can cancel in flight and retries without applying unverified files",async()=>{
  const {client,prepare,install}=setup();
  await client.action("check");
  prepare.mockImplementationOnce((_r,_p,signal)=>new Promise((_resolve,reject)=>signal.addEventListener("abort",()=>reject(Error("cancel")))));
  const pending=client.action("download");
  await Promise.resolve();await client.action("cancel");await pending;
  expect(client.status().phase).toBe("available");
  prepare.mockRejectedValueOnce(Error("SHA-256 mismatch"));
  await client.action("download");await client.action("install");
  expect(install).not.toHaveBeenCalled();
  expect(client.status().phase).toBe("error");
  await client.action("download");
  expect(client.status().phase).toBe("ready");
});
it("checks the selected channel without allowing a downgrade",()=>{
  const rows=["1.1.0","1.2.0-beta","1.3.0-alpha"].map(v=>({
    tag_name:"v"+v,prerelease:v.includes("-"),draft:false,body:"Release "+v,
    assets:["Setup","Portable"].map((t,i)=>{
      const name="illuminate-"+t+"-"+v.split("-")[0]+(i?".zip":".exe");
      return {name,state:"uploaded",size:2048,digest:"sha256:"+asset.sha256,
        browser_download_url:"https://github.com/TachibanaIcemoon/illuminate/releases/download/v"+v+"/"+name};
    })
  }));
  expect(selectWindowsUpdate(rows,"1.0.0-alpha","stable")?.version).toBe("1.1.0");
  expect(selectWindowsUpdate(rows,"1.0.0-alpha","beta")?.version).toBe("1.2.0-beta");
  expect(selectWindowsUpdate(rows,"1.0.0","alpha")?.version).toBe("1.3.0-alpha");
  expect(selectWindowsUpdate(rows,"1.3.0-alpha","stable")).toBeUndefined();
});
