import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile, symlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { describe, expect, it, afterEach, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { CampusError, defaultCampus, type CampusGateway } from "./campus-download.js";
import { LiteratureStore } from "./literature-store.js";
import { LibraryStore } from "./library-store.js";
import { ProjectFileStore } from "./project-file-store.js";
import type { PaperSearchAdapter } from "./paper-search-adapter.js";

const created:string[]=[];
const stores:LiteratureStore[]=[];
afterEach(async()=>{
  for(const store of stores.splice(0))store.dispose();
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
  const campus:CampusGateway={state:()=>({profile:defaultCampus,phase:"ready"}),dispose:vi.fn(),
    download:vi.fn(async()=>({bytes,host:"example.edu"}))};
  const adapter={dispose:vi.fn(),downloadSinglePaper:vi.fn(),verifyDois:vi.fn()};
  const library=new LibraryStore(root);
  const store=new LiteratureStore(root,library,adapter as unknown as PaperSearchAdapter,campus);
  stores.push(store);
  const add=(projectID:string, suffix:string)=>store.enqueueDownload({projectID,projectName:"Sample",useCampus:true,
    items:[{doi:"10.9999/"+suffix,title:"QA "+suffix}],includeSupplements:false});
  const wait=async(id:string)=>{
    let current;
    await vi.waitFor(async()=>{
      current=(await store.listDownloads()).find(t=>t.taskId===id);
      expect(current && !["queued","running"].includes(current.status)).toBe(true);
    },{timeout:4000,interval:15});
    return (await store.listDownloads()).find(t=>t.taskId===id)!;
  };
  return {root,bytes,project,local,campus,adapter,store,library,add,wait};
}

describe("project-specific PDF storage",()=>{
  it("links downloaded PDFs to a project once without overwriting an edited title",async()=>{
    const {library,store}=await fixture();
    const archive=async(suffix:string)=>{
      const [job]=await store.enqueueDownload({projectID:"alpha",projectName:"Sample",useCampus:true,
        items:[{doi:"10.9999/"+suffix,title:"QA "+suffix}],autoImportToPreview:true,includeSupplements:false});
      return vi.waitFor(async()=>{
        const task=(await store.listDownloads()).find(t=>t.taskId===job.taskId)!;
        expect(task.previewIssue).toBeUndefined();
        expect(task.previewPaperID).toBeTruthy();
        return task;
      },{timeout:4000,interval:25});
    };
    const first=await archive("one");
    const data=await library.load();
    expect(first.projectReadingFolder).toBeTruthy();
    expect(data.folders.find(f=>f.id===first.projectReadingFolder)?.name).toBe("Sample · 文献");
    expect(data.papers[0].folderID).toBe(first.projectReadingFolder);
    data.papers[0].title="Edited by user";
    await library.save(data);
    const again=await archive("two");
    expect(again.previewPaperID).toBe(first.previewPaperID);
    expect((await library.load()).papers.map(p=>p.title)).toEqual(["Edited by user"]);
  });
  it("can save only the project PDF when reader sync is off",async()=>{
    const {store,library,wait}=await fixture();
    await store.saveAdapterSettings({autoImportToPreview:false});
    const [job]=await store.enqueueDownload({projectID:"alpha",useCampus:true,
      items:[{doi:"10.9999/nosync"}],autoImportToPreview:true,includeSupplements:false});
    expect(job.autoImportToPreview).toBeFalsy();
    expect((await wait(job.taskId)).status).toBe("succeeded");
    expect((await library.load()).papers).toHaveLength(0);
  });
  it("signs in once for the list and rechecks the project folder before starting",async()=>{
    const {project,campus,local,store,wait}=await fixture();
    const account={loginPage:"https://example.edu/login",profile:defaultCampus,
      usernameHint:"••••",submit:true,enabled:true};
    let signedIn=false;
    campus.state=()=>({profile:defaultCampus,phase:signedIn?"ready":"signed-out",account});
    const request={useCampus:true,includeSupplements:false,projectID:"alpha",items:[{doi:"10.9999/abc"},{doi:"10.9999/bcd"}]};
    const signIn=vi.fn(async()=>{signedIn=true;});
    await expect(store.enqueueDownload(request,async()=>{throw Error("cancelled");})).rejects.toThrow(/cancelled/);
    await expect(store.enqueueDownload(request,async()=>{
      await project.bindLocalFolder("alpha",local);signedIn=true;
    })).rejects.toThrow(/文件夹发生变化/);
    expect(await store.listDownloads()).toHaveLength(0);
    expect(campus.download).not.toHaveBeenCalled();
    signedIn=false;
    const jobs=await store.enqueueDownload(request,signIn);
    expect(signIn).toHaveBeenCalledOnce();
    expect(jobs).toHaveLength(2);
    for(const job of jobs)expect((await wait(job.taskId)).projectStorage).toBe("local");
    const [more]=await store.enqueueDownload({...request,items:[{doi:"10.9999/additional"}]},signIn);
    await wait(more.taskId);
    expect(signIn).toHaveBeenCalledOnce();
  });

  it("respects an explicit public download even when the school account is enabled",async()=>{
    const {campus,store,add,wait}=await fixture();
    const [cached]=await add("alpha","reuse");
    await wait(cached.taskId);
    campus.state=()=>({profile:defaultCampus,phase:"signed-out",account:{profile:defaultCampus,enabled:true,
      usernameHint:"••••",submit:true,loginPage:"https://example.edu/login"}});
    const signIn=vi.fn(async()=>{throw Error("must not prompt");});
    const [job]=await store.enqueueDownload({projectID:"beta",items:[{doi:"10.9999/reuse"}],
      useEntitledAccess:false,useCampus:false,includeSupplements:false},signIn);
    expect((await wait(job.taskId)).status).toBe("succeeded");
    expect(signIn).not.toHaveBeenCalled();
  });
  it("retains both destinations for the same DOI, never overwrites, reuses a verified file",async()=>{
    const {project,local,campus,adapter,add,wait}=await fixture();
    await project.bindLocalFolder("alpha",local);
    const [first]=await add("alpha","a");
    const [other]=await add("beta","a");
    expect(other.taskId).not.toBe(first.taskId);
    const a=await wait(first.taskId), b=await wait(other.taskId);
    expect(a.status).toBe("succeeded"); expect(b.status).toBe("succeeded");
    expect(a.projectStorage).toBe("local");
    expect(a.pdfPath).toBe(join(local,a.projectFile!));
    expect(b.projectStorage).toBe("archive");
    expect(b.pdfPath).toBe(join(project.root("beta"),b.projectFile!));
    expect((await readFile(a.pdfPath!)).equals(await readFile(b.pdfPath!))).toBe(true);
    expect(adapter.downloadSinglePaper).not.toHaveBeenCalled();
    expect(campus.download).toHaveBeenCalled();
    const [same]=await add("alpha","a");await wait(same.taskId);
    expect((await readdir(join(local,"论文"))).length).toBe(1);
    expect(campus.download).toHaveBeenCalledTimes(1);
    const saved=await wait(same.taskId);
    await writeFile(saved.pdfPath!,"replaced");
    const [retry]=await add("alpha","a");
    const recovered=await wait(retry.taskId);
    expect(recovered.status).toBe("succeeded");
    expect(recovered.pdfPath).not.toBe(saved.pdfPath);
    expect(campus.download).toHaveBeenCalledTimes(2);
  });
  it("keeps serial school downloads for the selected list and permits a manual authenticated retry",async()=>{
    const {campus,store,wait}=await fixture();
    store.saveAdapterSettings({concurrencyMode:"parallel",maxConcurrentDownloads:3});
    const prev=campus.download;
    let running=0,max=0;
    const order:string[]=[];
    let blocked=true;
    campus.download=async (doi,key,signal)=>{
      running++; max=Math.max(max,running);order.push(doi);
      try{
        await new Promise(resolve=>setTimeout(resolve,12));
        if(doi.endsWith("/b")&&blocked)throw new CampusError("login");
        return await prev(doi,key,signal);
      }finally{running--;}
    };
    const tasks=await store.enqueueDownload({projectID:"alpha",useCampus:true,includeSupplements:false,
      items:["a","b","c"].map(s=>({doi:"10.9999/"+s,title:s}))});
    await wait(tasks[2].taskId);
    expect(max).toBe(1);
    expect(order).toEqual(["10.9999/a","10.9999/b","10.9999/c"]);
    const failed=await wait(tasks[1].taskId);
    expect(failed).toMatchObject({status:"failed",failureClass:"needs_user",projectID:"alpha"});
    expect(failed.pdfPath).toBeUndefined();
    blocked=false;
    await store.retryDownload(failed.taskId,true);
    expect(await wait(failed.taskId)).toMatchObject({status:"succeeded",projectID:"alpha"});
  });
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
