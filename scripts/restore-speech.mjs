import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const resources = fileURLToPath(new URL("../resources/speech-models/", import.meta.url));
const {name, source, archiveSHA256, files} = JSON.parse(await readFile(join(resources,"manifest.json"),"utf8"));
if (!/^sherpa-onnx-[0-9a-z-]+$/.test(name) ||
    source!=="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"+name+".tar.bz2")
  throw Error("Unexpected speech archive location");
const expected = ["model.int8.onnx", "tokens.txt"];
const destination = join(resources, name);
const verify=async(file,expectedHash)=>{
  if(!(await lstat(file)).isFile())throw Error("Invalid speech file: "+file);
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(file))hash.update(chunk);
  if(hash.digest("hex")!==expectedHash)throw Error("Speech file checksum mismatch: "+file);
};
await mkdir(destination,{recursive:true});
if (await realpath(destination)!==resolve(destination))throw Error("Unexpected speech model directory");
if(expected.some(f=>!existsSync(join(destination,f)))){
  const temp=await realpath(tmpdir());
  const folder=await mkdtemp(join(temp,"illuminate-speech-"));
  const supplied=process.argv[2];
  try{
    const archive=supplied?resolve(supplied):join(folder,"model.tar.bz2");
    if(!supplied)execFileSync(process.platform==="win32"?"curl.exe":"curl",
      ["-fSL","--proto","=https","--proto-redir","=https","--retry","3","--connect-timeout","30","--max-time","1200","-o",archive,source],
      {stdio:"inherit",windowsHide:true});
    await verify(archive,archiveSHA256);
    execFileSync(process.platform==="win32"?"tar.exe":"tar",
      ["-xf",archive,"-C",folder,...expected.map(f=>name+"/"+f)],{stdio:"inherit",windowsHide:true});
    for(const f of expected)await verify(join(folder,name,f),files[f]);
    for(const f of expected){
      const target=join(destination,f);
      if(!existsSync(target))await copyFile(join(folder,name,f),target,constants.COPYFILE_EXCL);
    }
  } finally {
    if(dirname(folder)===temp && await realpath(folder)===folder)await rm(folder,{recursive:true,force:true,maxRetries:5});
  }
}
for(const f of expected)await verify(join(destination,f),files[f]);
console.log("Verified local speech model",name);
