import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile, symlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { describe, expect, it, afterEach, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { ProjectFileStore } from "./project-file-store.js";

const created:string[]=[];
afterEach(async()=>{
  for(const root of created.splice(0)){
    if(dirname(root)!==process.cwd() || await realpath(root)!==root)throw Error("unexpected fixture path");
    await rm(root,{recursive:true,force:true,maxRetries:5});
  }
});
async function fixture() {
  const root=await mkdtemp(join(process.cwd(),".illuminate-project-papers-"));
  created.push(root);
  const doc=await PDFDocument.create();
  doc.addPage().drawText("Sample article");
  const bytes=await doc.save();
  const project=new ProjectFileStore(root);
  const local=join(root,"selected");
  await mkdir(local);
  return {project,local,root,bytes};
}
describe("project-specific PDF storage",()=>{
  it("detects rebinding while queued and refuses non-PDF content or directory links",async()=>{
    const {project,root,local,bytes}=await fixture();
    const initial=await project.paperDestination("gamma");
    await project.bindLocalFolder("gamma",local);
    const active=await project.paperDestination("gamma");
    const signal=new AbortController().signal;
    await expect(project.savePaper("gamma",initial.stamp,"A",bytes,signal)).rejects.toThrow(/目录已改变/);
    await expect(project.savePaper("gamma",active.stamp,"A",Buffer.from("<html>login</html>"),signal)).rejects.toThrow(/PDF/);
    expect(await readdir(local)).toHaveLength(0);
    const remote=join(root,"unrelated");
    await mkdir(remote);
    await symlink(remote,join(local,"论文"),process.platform==="win32"?"junction":"dir");
    await expect(project.savePaper("gamma",active.stamp,"A",bytes,signal)).rejects.toThrow();
    expect(await readdir(remote)).toHaveLength(0);
  });
  it("normalizes titles and keeps existing user content untouched",async()=>{
    const {project,bytes}=await fixture();
    const {stamp}=await project.paperDestination("p");
    const signal=new AbortController().signal;
    const original=await project.savePaper("p",stamp,"../unsafe/QA?",bytes,signal);
    await writeFile(original.file,"original");
    const saved=await project.savePaper("p",stamp,"../unsafe/QA?",bytes,signal);
    expect(original.file).not.toBe(saved.file);
    expect(dirname(saved.file)).toBe(join(project.root("p"),"论文"));
    expect(await readFile(original.file,"utf8")).toBe("original");
  });
});
