import {describe,expect,it} from "vitest";
import type {Paper} from "../../shared/models";
import {clipsMarkdown,findClips,makeClipping,updateClipping} from "./clippings";
import {readingIntent} from "./intent";
import {sourceTrail,validDestination} from "./trace";
import {openComparison,schemas} from "./comparison";
import {reference} from "./sources";

const paper:Paper={id:"A",title:"Microscopy study",filename:"not-exported.pdf",pageCount:2,
  doi:"10.9999/a",lastPage:0,addedAt:1,isFavorite:false,messages:[],notes:"private notes",reports:{},bookmarks:[]};
const quote="The same procedure was used in the second series.";
describe("project excerpts",()=>{
  it("de-duplicates by project, article, page and normalized quotation only",async()=>{
    const item=await makeClipping("one",paper,2,quote);
    const match=await makeClipping("one",{...paper,title:"Revised"},2," The same\nprocedure was used in the second series. ");
    expect(item.id).toEqual(match.id);
    expect(JSON.stringify(item)).not.toMatch(/private notes|not-exported/);
    for(const other of [await makeClipping("one",paper,1,quote),await makeClipping("two",paper,2,quote),
      await makeClipping("one",{...paper,id:"B"},2,quote),await makeClipping("one",paper,2,quote+" More.")])
      expect(other.id).not.toBe(item.id);
    await expect(makeClipping("one",paper,3,quote)).rejects.toThrow();
    await expect(makeClipping("one",paper,1,"A".repeat(1601))).rejects.toThrow();
    await expect(updateClipping("other",item,null)).rejects.toThrow(/项目/);
  });
  it("keeps private annotations out by default and escapes links, markup and paths",async()=>{
    const item={...await makeClipping("one",paper,2,quote+" <script> ![photo](https://example.com/secret)"),note:"group A demo@example.org"};
    expect(findClips([item],"microscopy series")).toHaveLength(1);
    expect(findClips([item],"group A")).toHaveLength(1);
    expect(findClips([item],"missing")).toHaveLength(0);
    expect(clipsMarkdown([item],false)).not.toMatch(/script>|!\[|photo\]|example\.com|group A|example\.org|not-exported|private notes/);
    const withNotes=clipsMarkdown([item],true);
    expect(withNotes).toContain("group A");
    expect(withNotes).toContain("10.9999/a");
    expect(withNotes).not.toContain("example.org");
  });
  it("opens the requested collection without searching online",()=>{
    expect(readingIntent("打开项目摘录")).toMatchObject({view:"library",clips:{},immediate:true});
    expect(readingIntent("在网上查找文献")).toBeUndefined();
    expect(readingIntent("本项目的摘录夹里查找 催化剂")).toMatchObject({clips:{query:"催化剂"}});
  });
  it("resumes the exact review row, respecting the current filter",()=>{
    const table=openComparison([paper],{kind:"reaction",fields:[...schemas.reaction],goal:"test"});
    table.rows=["a","b","c"].map(id=>({id,page:2,quote,ref:reference(paper),edits:{},original:{},note:"",verdict:"pending"}));
    const route=sourceTrail({kind:"compare",data:table},table.rows[2],["b","c"]);
    expect(route?.items).toHaveLength(2);
    expect(route?.cursor).toBe(1);
    expect(validDestination(table.rows[0],undefined)).toBe(false);
    expect(validDestination(table.rows[0],{...paper,doi:"10.9999/b"})).toBe(false);
    expect(validDestination(table.rows[0],paper)).toBe(true);
  });
});
