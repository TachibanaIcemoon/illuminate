import { describe, expect, it, vi } from "vitest";
import { fileSources, droppedSources, byteLength } from "../utils/fileSources";
import { identifyUploads, headerText } from "./chatFiles";
import { hplcUploads } from "../hplc/dropFiles";
import { readMoleculeFiles } from "../molecule/moleculeFiles";

describe("lazy conversation attachments", () => {
  it("admits a large multi-segment trajectory from the picker or drop without reading the whole batch", async () => {
    const files = Array.from({length:1001}, (_,i) => new File(["fixture"], i + ".dump"));
    // Model file metadata without allocating a 1 GiB test input on every CI run.
    for (const file of files) Object.defineProperty(file, "size", {value:1024 * 1024});
    Object.defineProperty(files[0], "arrayBuffer", {value:vi.fn(() => {throw Error("full read");})});
    const sources = await droppedSources({files, items:[]} as unknown as DataTransfer);
    expect(sources).toHaveLength(1001);
    expect(sources[0].blob).toBe(fileSources(files)[0].blob);
    expect(sources.reduce((n,s) => n + byteLength(s), 0)).toBeGreaterThan(256 * 1024 * 1024);
    const result = await identifyUploads({uploads:sources,mode:"auto"}, "", new AbortController().signal);
    expect(result.every(item => item.kind === "molecule")).toBe(true);
    expect(files[0].arrayBuffer).not.toHaveBeenCalled();
    await expect(hplcUploads(sources)).rejects.toThrow(/HPLC 批次/);
  });

  it("keeps folder paths, pairs PSF and DCD, and stops on abort", async () => {
    const blob = new File(["x"], "large.dcd");
    Object.defineProperty(blob, "size", {value: 512 * 1024 * 1024});
    vi.spyOn(blob, "arrayBuffer").mockRejectedValue(Error("unexpected full read"));
    const pages = [new File(["PSF"], "model.psf"), blob].map(file => [{
      isFile:true, fullPath:"/轨迹/"+file.name, file:(receive:(file:File)=>void) => receive(file),
    }]);
    const folder = {isDirectory:true, createReader:()=>({readEntries:(receive:(items:unknown[])=>void)=>receive(pages.shift() ?? [])})};
    const data = {items:[{kind:"file",webkitGetAsEntry:()=>folder}]} as unknown as DataTransfer;
    const files = await droppedSources(data);
    expect(files.map(f=>f.path)).toEqual(["轨迹/model.psf","轨迹/large.dcd"]);
    const controller = new AbortController();
    const result = await identifyUploads({uploads:files,mode:"auto"},"建模",controller.signal);
    expect(result.map(item=>item.kind)).toEqual(["molecule","molecule"]);
    await expect(hplcUploads(files)).rejects.toThrow(/HPLC 文件/);
    expect(blob.arrayBuffer).not.toHaveBeenCalled();
    controller.abort();
    await expect(droppedSources(data,controller.signal)).rejects.toMatchObject({name:"AbortError"});
  });

  it("only inspects a small CSV prefix", async () => {
    const file = new File(["a,b\n".repeat(10000)], "data.csv");
    vi.spyOn(file,"arrayBuffer").mockRejectedValue(Error("unexpected full read"));
    expect(await headerText(fileSources([file])[0])).toHaveLength(5600);
  });

  it("streams CR-only XYZ records and preserves both end frames when sampling", async () => {
    const blob = new Blob(["1\rframe\rC 0 0 0\r".repeat(10001),"1\rlast\rC 1 2 3"]);
    vi.spyOn(blob,"text").mockRejectedValue(Error("unexpected full read"));
    const data = await readMoleculeFiles([{name:"large.xyz",blob}]);
    expect(data.sampling).toMatchObject({sourceFrameCount:10002,loadedFrameCount:5002,automatic:true});
    expect(data.frames[0].positions[0]).toEqual([0,0,0]);
    expect(data.frames.at(-1)?.positions[0]).toEqual([1,2,3]);
  });

  it("rejects a cancelled read and a truncated trajectory", async () => {
    const sources=[{name:"test.xyz",blob:new Blob(["1\r\nincomplete\r\n"])}];
    const controller=new AbortController();
    controller.abort();
    await expect(readMoleculeFiles(sources,{},controller)).rejects.toMatchObject({name:"AbortError"});
    await expect(readMoleculeFiles(sources)).rejects.toThrow();
  });
});
