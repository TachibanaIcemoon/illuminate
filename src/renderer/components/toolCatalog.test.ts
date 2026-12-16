import { describe, expect, it } from "vitest";
import { conversationSkills, isLocalSkillInvocation, parseConversationSkill } from "../research/conversationSkills";
import { currentTool, tools } from "./toolCatalog";

describe("toolbox and quick search", () => {
  it.each(tools)("connects $id to the same chat destination as the toolbox", ({skill, title}) => {
    const invocation = parseConversationSkill(skill.command)!;
    expect(invocation.skill.id).toBe(skill.id);
    expect(invocation.skill.workspace).toBe(skill.workspace);
    expect(invocation.skill.defaultSubpage).toBe(skill.defaultSubpage);
    if (skill.workspace || skill.id === "settings") {
      const natural = parseConversationSkill("帮我打开" + title)!;
      expect(natural.skill.id).toBe(skill.id);
      expect(natural.skill.workspace).toBe(skill.workspace);
      expect(natural.skill.defaultSubpage).toBe(skill.defaultSubpage);
      expect(isLocalSkillInvocation(natural)).toBe(true);
    } else {
      expect(["docx","ocr"]).toContain(skill.id);
      expect(skill.tools.length).toBeGreaterThan(0);
    }
  });
  it("includes every skill once, plus the two direct workspace shortcuts", () => {
    const ids = tools.map(tool => tool.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([...conversationSkills.map(skill => skill.id), "knowledge", "hplc"].sort());
    expect(tools.find(tool => tool.id === "knowledge")?.skill).toMatchObject({
      workspace: "concepts", defaultSubpage: "knowledge-network", command: "/knowledge",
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
