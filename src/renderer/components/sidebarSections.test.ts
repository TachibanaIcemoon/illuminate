import { describe, expect, it } from "vitest";
import { assignSection, reorderSection, sidebarState } from "./sidebarSections";

describe("sidebar sections",()=>{
  it("restores independent project and chat memberships from versioned state",()=>{
    const groups = [
      {id:"g1",name:"甲",folded:true,items:["chat:a","project:a","chat:a",null]},
      {id:"g2",name:"乙",items:["chat:a","chat:b"]},
    ];
    const state=sidebarState(JSON.stringify({sections:groups,view:"projects",closedProjects:["p1","p1"]}));
    expect(state.view).toBe("projects");
    expect(state.closedProjects).toEqual(["p1"]);
    expect(state.sections[0].items).toEqual(["chat:a","project:a"]);
    expect(state.sections[1].items).toEqual(["chat:b"]);
    const moved=assignSection(state.sections,{kind:"chat",id:"b"},"g1");
    expect(moved[0]).toMatchObject({folded:false,items:["chat:b","chat:a","project:a"]});
    expect(moved[1].items).toEqual([]);
    expect(assignSection(moved,{kind:"project",id:"a"})[0].items).toEqual(["chat:b","chat:a"]);
    expect(assignSection(moved,{kind:"chat",id:"b"},"wrong")).toBe(moved);
    expect(reorderSection(moved,"g2",-1)[0].id).toBe("g2");
    expect(reorderSection(moved,"g1",-1)).toBe(moved);
  });
  it("preserves access to all ungrouped items when storage is unavailable or invalid",()=>{
    for(const entry of ["null","{","{}","1",JSON.stringify({sections:[null,{},false]})])
      expect(sidebarState(entry)).toEqual({view:"recent",sections:[],closedProjects:[]});
  });
});
