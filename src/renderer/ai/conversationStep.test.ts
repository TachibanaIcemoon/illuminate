import { describe, expect, it, vi } from "vitest";
import { conversationStep, callFingerprint } from "./conversationStep";
import { drawingAfterAnnouncement, parseToolCall } from "./researchToolCalls";
import { researchReplyPreview } from "./streamPreview";
import type { AIProgress } from "../../shared/ipc";

const question="帮我画一个苯炔，并生成对应的·3D结构给我看看";
const draw={action:"tool" as const, tool:"reactio_draw",arguments:{smiles:"C1=CC#CC=C1",title:"苯炔"}};
const announced="我会先绘制二维结构，再构建三维分子模型。\n\n"+JSON.stringify(draw);
const second=JSON.stringify({action:"tool",tool:"modeling_tool",arguments:{tool:"build_model",arguments:{kind:"molecule",parameters:{smiles:"CC"}}}});
const mixed=announced+"\n\n下面继续。\n"+second+"\n已完成";
function fixture(generate=vi.fn()) {
  return {ai:{generate,cancel:vi.fn()},system:"test",history:[{role:"user" as const,content:question}],question,
    signal:new AbortController().signal,progress:vi.fn(),status:vi.fn()};
}

describe("single-action conversation boundary",()=>{
  it.each(["list_models","build_model","compute_model","model_transaction","set_cell","select_atoms",
    "import_project_file","export_project_file"])("routes %s through the validated modeling runner",async tool=>{
    const args = fixture(vi.fn().mockResolvedValue(JSON.stringify({action:"tool",tool,arguments:{}})));
    expect(await conversationStep(args)).toEqual({call:{action:"tool",tool:"modeling_tool",arguments:{tool,arguments:{}}}});
  });
  it("recovers a single announced drawing without a second request or a tool JSON preview",async()=>{
    const args=fixture(vi.fn().mockResolvedValue(announced));
    expect(await conversationStep(args)).toEqual({call:draw});
    expect(args.ai.generate).toHaveBeenCalledTimes(1);
    expect(researchReplyPreview(announced)).toBe("");
    expect(researchReplyPreview(mixed)).toBe("");
  });
  it("does not execute snippets, examples, commands, partial or conflicting drawings",()=>{
    for (const s of [announced+" details",mixed,announced.slice(0,-1),announced.replace("reactio_draw","terminal_run_command")])
      expect(drawingAfterAnnouncement(s,question)).toBeUndefined();
    for (const q of ["不要画，只解释","请解释这段代码","画图接口示例","列出当前目录"])
      expect(drawingAfterAnnouncement(announced,q)).toBeUndefined();
    expect(parseToolCall(JSON.stringify({action:"tool",tool:"fake",arguments:{},tool_calls:[]}))).toBeUndefined();
    expect(parseToolCall(JSON.stringify([draw,draw]))).toBeUndefined();
  });
  it("re-plans malformed batches once, using the original request only",async()=>{
    const generate=vi.fn().mockResolvedValueOnce(mixed).mockResolvedValueOnce(JSON.stringify(draw));
    const options=fixture(generate);
    expect(await conversationStep(options)).toEqual({call:draw});
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][4]).toBe("json");
    expect(generate.mock.calls[1][1]).toEqual(options.history);
    expect(JSON.stringify(generate.mock.calls[1])).not.toContain("下面继续");
    const invalid=vi.fn().mockResolvedValue(mixed);
    await expect(conversationStep(fixture(invalid))).rejects.toThrow("单条有效指令");
    expect(invalid).toHaveBeenCalledTimes(2);
  });
  it("handles stringified arguments and single function payloads with strict names",()=>{
    const fn={name:draw.tool,arguments:JSON.stringify(draw.arguments)};
    expect(parseToolCall(JSON.stringify({...draw, arguments:fn.arguments}))).toEqual(draw);
    expect(parseToolCall(JSON.stringify({function_call:fn}))).toEqual(draw);
    const entry={type:"function",function:fn};
    expect(parseToolCall(JSON.stringify({tool_calls:[entry]}))).toEqual(draw);
    expect(parseToolCall(JSON.stringify({tool_calls:[entry,entry]}))).toBeUndefined();
    expect(parseToolCall(JSON.stringify({...draw,arguments:"[]"}))).toBeUndefined();
    expect(callFingerprint(draw)).toBe(callFingerprint({...draw,arguments:{title:"苯炔",smiles:"C1=CC#CC=C1"}}));
  });
  it("only retries a connection failure when no text or reasoning has arrived",async()=>{
    const error=Error("无法连接 AI 服务，未收到服务响应。请检查 API 根地址、网络和系统代理设置。");
    const generate=vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce("收到");
    expect(await conversationStep(fixture(generate))).toEqual({answer:"收到"});
    for (const type of ["text","reasoning"] as const) {
      const partial=vi.fn(async(_s,_m,_n,progress:(p:AIProgress)=>void)=>{progress({type,delta:"1"});throw error;});
      await expect(conversationStep(fixture(partial))).rejects.toThrow("未收到");
      expect(partial).toHaveBeenCalledTimes(1);
    }
    const denied=vi.fn().mockRejectedValue(Error("401"));
    await expect(conversationStep(fixture(denied))).rejects.toThrow("401");
    expect(denied).toHaveBeenCalledTimes(1);
  });
});
