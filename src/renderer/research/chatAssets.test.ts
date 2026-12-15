import { expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import * as store from "../workbench/persistence";
import { createResearchToolRunner } from "./researchToolRunner";
import type { ResearchConversation } from "./types";

it("reaches old project files past 30 rows, without listing other chats", async () => {
  const project = {id:"scope",name:"QA",createdAt:1,updatedAt:1,paperFolderIDs:[]};
  const conversation: ResearchConversation = {id:"one",projectID:project.id,title:"chat",messages:[],
    mode:"readOnly",createdAt:1,updatedAt:1,draft:""};
  const assets = Array.from({length:67},(_,i)=>({namespace:"notes", id:String(i), title:"note "+i,updatedAt:1}));
  const source = vi.spyOn(store,"listProjectAssets").mockResolvedValue([
    {...assets[0],namespace:"conversations",title:"hidden chat"}, ...assets,
  ]);
  try {
    const run = createResearchToolRunner({
      api:{} as IlluminateAPI, conversation, question:"查找笔记", sessionID:"test", signal:new AbortController().signal,
      currentOptions:{projects:{projects:[project],create:vi.fn()},papers:[],folders:[],onNavigate:vi.fn()},
      getCurrentProjects:()=>[project],getConversation:()=>conversation,persist:vi.fn(),citations:[],
    });
    const list = async (args:Record<string, unknown>) =>
      JSON.parse(await run({action:"tool",tool:"list_project_assets",arguments:args}));
    const first=await list({});
    expect(first).toEqual({entries:assets.slice(0,30),total:67,offset:0,nextOffset:30});
    const second=await list({offset:first.nextOffset});
    expect(second.entries).toEqual(assets.slice(30,60));
    const last=await list({offset:second.nextOffset});
    expect(last.entries).toEqual(assets.slice(60));
    expect(last.nextOffset).toBeNull();
    expect(await list({namespace:"notes",query:"NOTE 64"})).toEqual([assets[64]]);
    await expect(list({offset:-1})).rejects.toThrow();
  } finally {
    source.mockRestore();
  }
});
