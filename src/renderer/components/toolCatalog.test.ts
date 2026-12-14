import { describe, expect, it } from "vitest";
import { conversationSkills } from "../research/conversationSkills";
import { currentTool, tools } from "./toolCatalog";

describe("toolbox and quick search", () => {
  it("includes every skill once, plus the two direct workspace shortcuts", () => {
    const ids = tools.map(tool => tool.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([...conversationSkills.map(skill => skill.id), "knowledge", "hplc"].sort());
    expect(tools.find(tool => tool.id === "knowledge")?.skill).toMatchObject({
      workspace: "concepts", defaultSubpage: "knowledge-network", command: "/preview",
    });
    expect(tools.find(tool => tool.id === "hplc")?.skill).toMatchObject({
      workspace: "spectroscopy", defaultSubpage: "hplc-analysis", command: "/hplc",
    });
  });

  it("highlights each tool's landing page independently of expanded groups", () => {
    for (const { id, skill } of tools) {
      if (skill.workspace) expect(currentTool(skill.workspace, skill.defaultSubpage)).toBe(id);
    }
    expect(currentTool("research")).toBeUndefined();
    expect(currentTool("spectroscopy", "calibration")).toBe("spectrum");
    expect(currentTool("experiment", "agents")).toBe("experiment");
    expect(currentTool("paper-lookup", "lookup")).toBe("lookup");
    expect(currentTool("favorites")).toBe("preview");
  });
});
