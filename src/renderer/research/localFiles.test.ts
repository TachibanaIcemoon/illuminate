import {describe,expect,it,vi} from "vitest";
import type {ProjectFilesAPI, IlluminateAPI} from "../../shared/ipc";
import {asksForLocalFiles, localSource, permitsLocalChange, readLocalText, reviewAndWrite} from "./localFiles";
import {executeExtendedResearchTool} from "./workspaceAutomation";
import {checkSkillToolAccess, findConversationSkill, parseConversationSkill} from "./conversationSkills";

describe("folder conversation tools",()=>{
  it("routes file requests without interpreting ordinary laboratory questions as filesystem changes",()=>{
    expect(asksForLocalFiles('分析 @"数据/产率.csv"')).toBe(true);
    expect(asksForLocalFiles("请列出工作文件夹内所有文档")).toBe(true);
    expect(asksForLocalFiles("查阅光照反应的文献")).toBe(false);
    expect(permitsLocalChange("把清单保存为报告.md")).toBe(true);
    expect(permitsLocalChange("只读，不要修改文件")).toBe(false);
    expect(parseConversationSkill("/workspace 查看文件")?.skill.id).toBe("project");
    for(const tool of ["search_project_files","analyze_project_file","create_project_directory","write_project_file","edit_project_file"])
      expect(()=>checkSkillToolAccess(findConversationSkill("project")!,{action:"tool",tool,arguments:{}})).not.toThrow();
  });

  it("prevents writes without permission, explicit intent and confirmation",async()=>{
    const prepareLocalChange=vi.fn();
    const api={projectFiles:{prepareLocalChange}} as unknown as IlluminateAPI;
    const call={action:"tool" as const,tool:"write_project_file",arguments:{path:"result.md",content:"example"}};
    const base={api,signal:new AbortController().signal,projectID:"p",mode:"workspace" as const,question:"新建 result.md"};
    await expect(executeExtendedResearchTool(call,{...base,mode:"readOnly"})).rejects.toThrow("只读");
    await expect(executeExtendedResearchTool(call,{...base,question:"列出文件"})).rejects.toThrow("明确");
    await expect(executeExtendedResearchTool(call,base)).rejects.toThrow("确认");
    expect(prepareLocalChange).not.toHaveBeenCalled();
  });

  it("revokes a preview when cancelled or when the project changes during review",async()=>{
    for(const mode of ["cancel","abort","project"]) {
      const controller=new AbortController();
      let active=true;
      const resolveLocalChange=vi.fn(async()=>null);
      const files={prepareLocalChange:async()=>({ticket:"one"}),resolveLocalChange} as unknown as ProjectFilesAPI;
      const attempt=reviewAndWrite(files,"p",{kind:"mkdir",path:"abc"},controller.signal,async()=>{
        if(mode==="abort")controller.abort();
        if(mode==="project")active=false;
        return mode!=="cancel";
      },()=>{if(!active)throw Error("project changed");});
      if(mode==="cancel")expect(await attempt).toBeNull();
      else await expect(attempt).rejects.toThrow();
      expect(resolveLocalChange).toHaveBeenCalledExactlyOnceWith("p","one",false);
    }
  });

  it("decodes UTF-8 split between chunks and reconstructs the exact bytes of an attachment",async()=>{
    const text="A中文介绍\nB";
    const bytes=new TextEncoder().encode(text);
    const api={readLocalChunk:async(_:string,path:string,offset:number)=>({
      bytes:bytes.slice(offset,offset+2),size:bytes.length,revision:"constant",path,
    })} as ProjectFilesAPI;
    const signal=new AbortController().signal;
    expect(JSON.parse(await readLocalText(api,"p","中文.md",1,3,signal))).toMatchObject({text:"中文介",hasMore:true});
    const source=await localSource(api,"p","中文.md",signal);
    expect(await source.blob.text()).toBe(text);
  });
});
