import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import { executeExtendedResearchTool } from "./workspaceAutomation";
import type { ResearchToolCall } from "./types";
import { localReactioRequest, planStructureRequest, refersToPreviousDrawing } from "./reactioDrawingTool";
import { savedDrawing } from "./researchDrawing";

const create = vi.hoisted(() => vi.fn());
vi.mock("../chemistry/reactioDrawings", async (actual) => ({
  ...await actual<typeof import("../chemistry/reactioDrawings")>(), createReactioDrawing: create,
}));
const options = (mode: "workspace" | "readOnly" = "workspace") => ({
  projectID: "one", mode, api: {} as IlluminateAPI, signal: new AbortController().signal,
});
beforeEach(() => {
  create.mockReset();
  create.mockResolvedValue({ id: "native-sheet", title: "苯环" });
});

describe("persistent research drawing", () => {
  it("uses one verified structure for 2D, 3D and the combined request",()=>{
    const plain=planStructureRequest("帮我画一个苯炔");
    expect(plain?.draw?.arguments.smiles).toBe("C1#CC=CC=C1");
    expect(plain?.model).toBeUndefined();
    expect(planStructureRequest("画一下苯炔")?.draw).toEqual(plain?.draw);
    for(const topic of ["帮我画一个苯炔，并生成对应的·3D结构给我看看","画一个邻苯炔并生成三维模型","画苯炔，生成3D结构","画一个苯炔的二维结构和三维模型"]){
      const plan=planStructureRequest(topic);
      expect(plan?.draw?.arguments.smiles,topic).toBe("C1#CC=CC=C1");
      expect(plan?.model?.arguments).toMatchObject({tool:"build_model",arguments:{parameters:{smiles:plan?.draw?.arguments.smiles}}});
    }
    expect(planStructureRequest("benzyne","model")?.model?.tool).toBe("modeling_tool");
    expect(planStructureRequest("苯炔","draw")?.draw?.tool).toBe("reactio_draw");
    expect(planStructureRequest("帮我生成苯炔的3D结构")?.model?.tool).toBe("modeling_tool");
    expect(planStructureRequest("帮我画一个苯炔衍生物")).toBeUndefined();
    expect(planStructureRequest("请解释苯炔")).toBeUndefined();
    expect(planStructureRequest("帮我画一个苯环")?.draw?.arguments.smiles).toBe("c1ccccc1");
    expect(refersToPreviousDrawing("再生成对应的3D结构")).toBe(true);
    expect(refersToPreviousDrawing("生成另一个分子的3D结构")).toBe(false);
  });
  it("sends ordinary drawing requests to the same Reactio tool as /draw", async () => {
    const request = localReactioRequest("帮我画一个苯环分子", false)!;
    expect(request).toEqual(localReactioRequest("苯环"));
    expect(request).toMatchObject({ tool: "reactio_draw", arguments: { smiles: "c1ccccc1", title: "苯环" } });
    const scope = options();
    const result = await executeExtendedResearchTool(request, scope);
    expect(create).toHaveBeenCalledExactlyOnceWith("one", "苯环", { smiles: "c1ccccc1" }, scope.signal);
    expect(savedDrawing(request, result)).toEqual({ id: "native-sheet", title: "苯环", namespace: "reactio-draw" });
  });
  it("honors complete input and workspace write permission", async () => {
    expect(localReactioRequest("苯环", false)).toBeUndefined();
    expect(localReactioRequest("请帮我画一个苯环上的硝基", false)).toBeUndefined();
    expect(localReactioRequest("解释苯环")).toBeUndefined();
    expect(localReactioRequest("画反应 CCO>>CC=O", false)?.arguments.smiles).toBe("CCO>>CC=O");
    await expect(executeExtendedResearchTool(localReactioRequest("画苯环", false)!, options("readOnly")))
      .rejects.toThrow("允许工作区内修改");
    const retired: ResearchToolCall = { action: "tool", tool: "drawing_tool", arguments: { tool: "new_drawing" } };
    await expect(executeExtendedResearchTool(retired, options())).rejects.toThrow("尚未接入");
    expect(create).not.toHaveBeenCalled();
  });
  it("reads project text through the project API with explicit paging", async () => {
    const request = { action: "tool" as const, tool: "read_project_file", arguments: { path: "Sources/sample.txt", offset: 2, limit: 3 } };
    const api = { projectFiles: { read: vi.fn(async () => ({ path: "Sources/sample.txt", name: "sample.txt", bytes: new TextEncoder().encode("abcdef") })) } } as unknown as IlluminateAPI;
    const result = JSON.parse(await executeExtendedResearchTool(request, { ...options("readOnly"), api }));
    expect(result.text).toBe("cde");
    expect(api.projectFiles!.read).toHaveBeenCalledWith("one", "Sources/sample.txt");
  });
});
