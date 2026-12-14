import { describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import { parseToolCall } from "../ai/researchToolCalls";
import { checkSkillToolAccess, conversationSkills, findConversationSkill, OPEN_SKILL_TOOLS } from "./conversationSkills";
import { researchToolNames, researchToolSpecification, researchToolTitle } from "./context";
import { createResearchToolRunner } from "./researchToolRunner";
import type { ResearchConversation } from "./types";
import { workspaceToolNames, workspaceToolSpecification } from "./workspaceAutomation";

const names = [...researchToolNames,...workspaceToolNames];
describe("conversation tool registry",()=>{
  it("keeps the allowlist, skill descriptions and model-facing argument specifications in sync",()=>{
    expect(new Set(OPEN_SKILL_TOOLS).size).toBe(OPEN_SKILL_TOOLS.length);
    expect(names.sort()).toEqual([...OPEN_SKILL_TOOLS].sort());
    const catalog=researchToolSpecification()+"\n"+workspaceToolSpecification();
    for (const tool of names) {
      expect(catalog.split("\n").some(line=>line.startsWith(tool+" ")), tool).toBe(true);
      expect(researchToolTitle(tool),tool).not.toBe(tool);
    }
    for(const skill of conversationSkills){
      expect(findConversationSkill(skill.command)?.id).toBe(skill.id);
      for(const tool of skill.tools)expect(names,skill.command+" "+tool).toContain(tool);
    }
    console.log("Conversation manifest",conversationSkills.length, "skills",names.length,"tools",names.join(","));
  });

  // This is a routing test, not a claim of successful scientific calculations.
  // Empty inputs must reach a real handler (or its validation/permission gate).
  it.each(OPEN_SKILL_TOOLS)("dispatches %s without invoking unknown-tool fallback",async tool=>{
    const project={id:"audit",name:"test",createdAt:1,updatedAt:1,paperFolderIDs:[]};
    const record: ResearchConversation={id:"thread",projectID:project.id,title:"test",
      mode:"readOnly",draft:"",messages:[],createdAt:1,updatedAt:1};
    const api={
      research:{search:vi.fn(async()=>[])},
      projectFiles:{list:vi.fn(async()=>[]),getLocalFolder:vi.fn(async()=>null),searchLocal:vi.fn()},
      terminal:{listSessions:vi.fn(async()=>[])},
      hplc:{list:vi.fn(async()=>[])},
      reaction:{list:vi.fn(async()=>({projects:[]}))},
      literature:{},
    } as unknown as IlluminateAPI;
    const skill=findConversationSkill("project")!;
    const call=parseToolCall(JSON.stringify({action:"tool",tool,arguments:{}}))!;
    checkSkillToolAccess(skill,call);
    const run=createResearchToolRunner({
      api,skill,conversation:record,sessionID:"test",signal:new AbortController().signal,question:"查看可用资料",
      currentOptions:{projects:{projects:[project],create:vi.fn()},papers:[],folders:[],onNavigate:vi.fn()},
      getCurrentProjects:()=>[project],getConversation:()=>record,persist:vi.fn(),citations:[],
    });
    let result:string;
    try {
      result=await run(call);
    } catch(error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(TypeError);
      expect(error).not.toBeInstanceOf(ReferenceError);
      expect((error as Error).message).not.toMatch(/该工具尚未接入|未注册的工具|未知的.*工具|工具未接入|此科学计算工具尚未接入/);
      return;
    }
    expect(typeof result).toBe("string");
  });
});
