import {expect,it} from "vitest";
import type {Paper} from "../../shared/models";
import {paperIndex,quickLibrary} from "./quickLibrary";
import {matchDownloaded} from "./searchBridge";

const paper=(id:string,doi?:string)=>({id,doi,title:"Same title"} as Paper);
const doi="10.9999/paper";
const one=paper("A",doi);
const other=paper("B",doi);
const supplement={...paper("C",doi),parentPaperId:"A"};
const task={projectID:"one",previewPaperID:"A",status:"succeeded" as const};
it("matches an imported project record by its real identifier or a unique DOI",()=>{
  const find=matchDownloaded("one",[one,supplement]);
  expect(find({doi:"https://doi.org/10.9999/Paper"})).toEqual(one);
  expect(find({},task)).toEqual(one);
  expect(find({localId:"A"})).toEqual(one);
  expect(find({},undefined,{previewPaperId:"A"})).toEqual(one);
});
it("never selects an ambiguous copy, supplement, conflicting DOI or another project's task",()=>{
  const find=matchDownloaded("one",[one,other,supplement]);
  expect(find({doi})).toBeUndefined();
  expect(find({doi},task)).toEqual(one);
  expect(find({}, {...task,status:"failed"})).toBeUndefined();
  expect(find({}, {...task,projectID:"two"})).toBeUndefined();
  expect(find({localId:"C"})).toBeUndefined();
  expect(find({doi:"10.9999/unrelated"},task)).toBeUndefined();
  expect(matchDownloaded("two",[])({localId:"A",doi},task)).toBeUndefined();
});

it("finds current-project papers first and indexes no notes, filenames or conversations",()=>{
  const index=paperIndex([{...one,notes:"private note",filename:"secret.pdf",tags:["光催化"]},
    {...other,authors:["A Researcher"],title:"密度泛函理论"}],new Set(["B"]));
  expect(quickLibrary(index,"").map(p=>p.id)).toEqual(["B","A"]);
  expect(quickLibrary(index,"DFT").map(p=>p.id)).toEqual(["B"]);
  expect(quickLibrary(index,"光催化")).toHaveLength(1);
  expect(quickLibrary(index,"Researcher paper")).toHaveLength(1);
  expect(JSON.stringify(index)).not.toMatch(/secret|private/);
});
