import { describe,expect,it,vi } from "vitest";
import { runAgentGraph, type AgentPlan } from "./agentGraph";

describe("LangGraph scheduling",()=>{
  it("isolates simultaneous sessions and only executes the operation that was requested",async()=>{
    const events:string[]=[];
    const run=(name:string)=>runAgentGraph(()=>({
      path:"chat",stages:1,maxTurns:2,
      prepare:()=>({decide:async turn=>turn?"next":async()=>{
        events.push(name);return "again";
      }}),
    }));
    await Promise.all([run("first"),run("second")]);
    expect(events.sort()).toEqual(["first","second"]);
  });
  it("aborts between a decision and an irreversible action",async()=>{
    const abort=new AbortController(),tool=vi.fn();
    const task=runAgentGraph(()=>({
      path:"chat",stages:1,maxTurns:2,prepare:()=>({decide:async()=>{
        abort.abort();return tool;
      }}),
    }),{signal:abort.signal});
    await expect(task).rejects.toMatchObject({name:"AbortError"});
    expect(tool).not.toHaveBeenCalled();
  });
  it("uses graph transitions to bound each role and carry on after a recoverable failure",async()=>{
    const trace:string[]=[],finish=vi.fn(),failed=vi.fn(async()=>"next" as const);
    const plan:AgentPlan={path:"research",stages:3,maxTurns:2,finish,failed,
      prepare:index=>index===0?"skip":{decide:async()=>index===1?"again":"next"}};
    await runAgentGraph(()=>plan,{onNode:(name,index)=>trace.push(name+index)});
    expect(trace).toEqual(["route0","prepare0","advance0","prepare1","model1","model1","model1","advance1","prepare2","model2","advance2","finish3"]);
    expect(failed).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
  });
  it("stops at a parked step and resumes from the stored cursor",async()=>{
    const calls:number[]=[];
    const run=(first:number)=>runAgentGraph(()=>({path:"experiment",first,stages:3,maxTurns:1,
      prepare:index=>({execute:async()=>{calls.push(index);return index===1?"stop":"next";}}),
    }));
    await run(0);expect(calls).toEqual([0,1]);
    await run(2);expect(calls).toEqual([0,1,2]);
  });
});
