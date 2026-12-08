import { describe, expect, it, vi } from "vitest";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatch } from "../../shared/hplc/types";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import { filesToHplcUploads, isHplcArchiveFileName, isHplcCandidateFileName } from "../hplc/dropFiles";
import * as moleculeStorage from "../molecule/projectStore";
import { parseMoleculeText } from "../molecule/parsers";
import {
  checkSkillToolAccess, conversationSkills, findConversationSkill, isLocalSkillInvocation,
  parseConversationSkill, searchConversationSkills, skillDraft, skillSourceMatches,
} from "./conversationSkills";
import { inspectBoundContext, researchToolSpecification, resolveOpenWorkspaceTarget } from "./context";
import { extractHplcBatchReceipt, importAndAnalyzeHplcUploads } from "./hplcTools";
import { executeSkillAnalysisTool } from "./skillAnalysisTools";
import { contextKindTitle, workspaceForContext, type ResearchConversation, type ResearchToolCall } from "./types";

const call = (tool: string, args: Record<string, unknown>): ResearchToolCall => ({ action: "tool", tool, arguments: args });

describe("conversation skills", () => {
  it("exposes every workbench and parses its canonical and alias commands", () => {
    expect(conversationSkills.map((skill) => skill.workspace).filter(Boolean)).toEqual([
      "research-runs", "projects", "library", "concepts", "analysis", "spectroscopy",
      "molecules", "drawing", "modeling", "wavefunction", "reaction", "hplc", "terminal",
    ]);
    for (const skill of conversationSkills) {
      const invocation = parseConversationSkill(skill.command);
      expect(invocation?.skill.id).toBe(skill.id);
      expect(isLocalSkillInvocation(invocation!)).toBe(skill.id === "settings" || (!!skill.workspace && skill.id !== "research"));
    }
    expect(parseConversationSkill("/MODEL 核对模型")?.topic).toBe("核对模型");
    expect(parseConversationSkill("/wave")?.skill.id).toBe("wavefunction");
    expect(parseConversationSkill("/uplc 生成二苯甲醇产率曲线")?.skill.id).toBe("hplc");
    expect(parseConversationSkill("/色谱")?.skill.id).toBe("hplc");
    expect(parseConversationSkill("/ssh")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/终端")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/data-info")).toBeUndefined();
    expect(searchConversationSkills("网格").map((skill) => skill.id)).toContain("wavefunction");
    expect(searchConversationSkills("液相").map((skill) => skill.id)).toContain("hplc");
    expect(searchConversationSkills("sftp").map((skill) => skill.id)).toContain("terminal");
  });

  it("preserves the user's question while selecting or switching skills", () => {
    const data = findConversationSkill("data")!;
    expect(skillDraft(data, "计算统计\n使用第二列")).toBe("/data 计算统计\n使用第二列");
    expect(skillDraft(data, "/re")).toBe("/data ");
    expect(skillDraft(data, "/model 导出摘要")).toBe("/data 导出摘要");
  });

  it("limits skill disclosure and actual tool targets to the selected area", () => {
    const skill = findConversationSkill("data")!;
    expect(researchToolSpecification(skill.tools)).toContain("analyze_data");
    expect(researchToolSpecification(skill.tools)).not.toContain("analyze_spectrum");
    expect(() => checkSkillToolAccess(skill, call("drawing_tool", {}))).toThrow("操作范围");
    expect(() => checkSkillToolAccess(skill, call("inspect_asset", { namespace: "wavefunction" }))).toThrow("来源类型");
    expect(() => checkSkillToolAccess(skill, call("open_workspace", { workspace: "analysis" }))).not.toThrow();
    expect(() => checkSkillToolAccess(skill, call("open_workspace", { workspace: "reaction" }))).toThrow("工作区");
    expect(skillSourceMatches(skill, { kind: "paper", title: "论文", sourceID: "p" })).toBe(false);
  });

  it("opens a real reaction project with its typed source", () => {
    const resolve = (id: string) => resolveOpenWorkspaceTarget(
      call("open_workspace", { workspace: "reaction", id }), { id: "work", name: "项目" }, [], [],
      [{ id: "rx", name: "反应项目 A" }],
    );
    expect(resolve("rx")).toMatchObject({ workspace: "reaction", namespace: "reaction", context: { sourceID: "rx" } });
    expect(() => resolve("invented")).toThrow("找不到");
  });

  it("computes screening and optimization from the actual reaction workspace without saving either", async () => {
    const project = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
    const get = vi.fn(async () => project);
    const api = { get } as unknown as ReactionAPI;
    const conversation: ResearchConversation = {
      id: "chat", projectID: "product", title: "配置", createdAt: 1, updatedAt: 1, draft: "",
      mode: "readOnly", messages: [], context: { kind: "reaction", sourceID: project.id, title: project.name },
    };
    const signal = new AbortController().signal;
    const snapshot = JSON.stringify(project);
    const screened = await executeSkillAnalysisTool(call("screen_reaction_conditions", { design: "cartesian" }), conversation, api, signal);
    const ranked = await executeSkillAnalysisTool(call("rank_reaction_conditions", {
      count: 1, objectives: [{ metric: "yieldPct", direction: "maximize", weight: 1 }],
    }), conversation, api, signal);
    expect(JSON.parse(screened).generated).toBeGreaterThan(0);
    expect(JSON.parse(ranked).strategy).toBe("initial-exploration");
    expect(get).toHaveBeenNthCalledWith(1, project.id);
    expect(get).toHaveBeenNthCalledWith(2, project.id);
    expect(JSON.stringify(project)).toBe(snapshot);
  });

  it("computes a saved molecule distance and rejects the same id from another project", async () => {
    const store = new moleculeStorage.InMemoryMoleculeProjectStore();
    const text = "2\nfirst frame\nH 0 0 0\nH 1.5 0 0\n";
    await store.putProject({
      id: "molecule-skill", title: "Two atoms", filename: "fixture.xyz", createdAt: 1,
      source: new Blob([text]), dataset: parseMoleculeText(text, "xyz"), workspaceProjectID: "work",
    });
    const mock = vi.spyOn(moleculeStorage, "defaultMoleculeProjectStore").mockReturnValue(store);
    try {
      const record: ResearchConversation = {
        id: "chat", projectID: "work", title: "结构", createdAt: 1, updatedAt: 1, draft: "", mode: "readOnly", messages: [],
        context: { kind: "molecule", sourceID: "molecule-skill", title: "Two atoms" },
      };
      const signal = new AbortController().signal;
      const request = call("analyze_molecule", { mode: "cv", kind: "distance", atoms: [1, 2] });
      const result = await executeSkillAnalysisTool(request, record, undefined, signal);
      expect(JSON.parse(result).series.points[0].value).toBeCloseTo(1.5);
      await expect(executeSkillAnalysisTool(request, { ...record, projectID: "other" }, undefined, signal))
        .rejects.toThrow("不属于当前项目");
    } finally {
      mock.mockRestore();
    }
  });

  it("validates HPLC candidate files and converts File lists to bounded HplcUploads", async () => {
    expect(isHplcCandidateFileName("2025_autumn.rar")).toBe(true);
    expect(isHplcCandidateFileName("batch.ZIP")).toBe(true);
    expect(isHplcCandidateFileName("archive.7z")).toBe(true);
    expect(isHplcCandidateFileName("325B-A-1.pdf")).toBe(true);
    expect(isHplcCandidateFileName("光反应结果统计数据.xlsx")).toBe(true);
    expect(isHplcCandidateFileName("notes.docx")).toBe(false);
    expect(isHplcArchiveFileName("2025_autumn.rar")).toBe(true);
    expect(isHplcArchiveFileName("325B-A-1.pdf")).toBe(false);

    const sampleFile = new File([new Uint8Array([1, 2, 3, 4])], "325B-A-1.pdf", { type: "application/pdf" });
    const uploads = await filesToHplcUploads([sampleFile]);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].path).toBe("325B-A-1.pdf");
    expect([...uploads[0].bytes]).toEqual([1, 2, 3, 4]);
    await expect(filesToHplcUploads([])).rejects.toThrow("没有可读取的文件");
  });

  it("wires /hplc context, workspace navigation, batch tools, and curve generation", async () => {
    const hplcSkill = findConversationSkill("hplc")!;
    const terminalSkill = findConversationSkill("terminal")!;
    expect(contextKindTitle("hplc")).toBe("HPLC 批次");
    expect(workspaceForContext({ kind: "hplc", sourceID: "b1", title: "2025秋" })).toBe("hplc");
    expect(skillSourceMatches(hplcSkill, { kind: "hplc", sourceID: "b1", title: "2025秋" })).toBe(true);
    expect(researchToolSpecification(hplcSkill.tools)).toContain("plot_hplc_curve");
    expect(() => checkSkillToolAccess(hplcSkill, call("open_workspace", { workspace: "hplc" }))).not.toThrow();
    expect(() => checkSkillToolAccess(terminalSkill, call("open_workspace", { workspace: "terminal" }))).not.toThrow();

    expect(
      resolveOpenWorkspaceTarget(
        call("open_workspace", { workspace: "hplc", id: "batch-2025" }),
        { id: "work", name: "项目" },
        [],
        [],
        [],
        [{ id: "batch-2025", name: "2025秋季光反应" }],
      ),
    ).toMatchObject({
      workspace: "hplc",
      id: "batch-2025",
      namespace: "hplc",
      context: { kind: "hplc", sourceID: "batch-2025", title: "2025秋季光反应" },
    });
    expect(
      resolveOpenWorkspaceTarget(
        call("open_workspace", { workspace: "terminal" }),
        { id: "work", name: "项目" },
        [],
        [],
      ),
    ).toEqual({ workspace: "terminal" });

    const fixtureBatch: HplcBatch = {
      schema: 1,
      id: "batch-2025",
      name: "2025秋季光反应",
      createdAt: "2026-12-06T05:00:00.000Z",
      revision: 1,
      files: [
        { id: "f1", path: "325B-A-1.pdf", format: "external-standard", state: "parsed" },
        { id: "f2", path: "325B-A-2.pdf", format: "external-standard", state: "parsed" },
        { id: "f3", path: "329A-A-1.pdf", format: "external-standard", state: "parsed" },
      ],
      reports: [
        { id: "r1", fileID: "f1", path: "325B-A-1.pdf", format: "external-standard", sampleName: "325B-A-1", peaks: [], mismatched: false },
        { id: "r2", fileID: "f2", path: "325B-A-2.pdf", format: "external-standard", sampleName: "325B-A-2", peaks: [], mismatched: false },
        { id: "r3", fileID: "f3", path: "329A-A-1.pdf", format: "external-standard", sampleName: "329A-A-1", peaks: [], mismatched: false },
      ],
      curves: [
        { id: "c1", compound: "benzhydrol", source: "pdf", slope: 10792.75, intercept: -18.74, retentionMin: 2.001, points: [], method: "reported", review: "embedded" },
      ],
      references: [],
      config: {
        analytes: [
          { id: "a-hydrol", name: "二苯甲醇", role: "product", retentionMin: 2.001, molecularWeight: 184.23, productPerSubstrate: 1 },
          { id: "a-phenone", name: "二苯甲酮", role: "substrate", retentionMin: 2.982, molecularWeight: 182.22 },
          { id: "a-pinacole", name: "四苯基乙二醇", role: "product", retentionMin: 5.834, molecularWeight: 366.46, productPerSubstrate: 0.5 },
        ],
        toleranceMin: 0.1,
        minCorrelation: 0.99,
        reaction: { initialMassMg: 36.4, initialMmol: 0.2, volumeMl: 2, dilutionFactor: 100 },
        groupRules: [],
        reviews: {},
      },
      importWarnings: [],
      analysis: {
        warnings: [],
        results: [
          {
            id: "r1", fileID: "f1", path: "325B-A-1.pdf", sample: "325B-A-1", group: "325B-A", excluded: false,
            remainingPct: 18.5, conversionPct: 81.5,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.042, massMg: 8.4, yieldPct: 22.8 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.034, massMg: 6.8 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.105, massMg: 21.0, yieldPct: 57.3 },
            ],
          },
          {
            id: "r2", fileID: "f2", path: "325B-A-2.pdf", sample: "325B-A-2", group: "325B-A", excluded: false,
            remainingPct: 14.0, conversionPct: 86.0,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.049, massMg: 9.8, yieldPct: 26.6 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.025, massMg: 5.0 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.108, massMg: 21.6, yieldPct: 58.9 },
            ],
          },
          {
            id: "r3", fileID: "f3", path: "329A-A-1.pdf", sample: "329A-A-1", group: "329A-A", excluded: false,
            remainingPct: 8.0, conversionPct: 92.0,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.062, massMg: 12.4, yieldPct: 33.7 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.015, massMg: 3.0 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.102, massMg: 20.4, yieldPct: 55.7 },
            ],
          },
        ],
      },
      audit: [],
    };

    const hplcAPI = {
      list: vi.fn(async () => [{ id: fixtureBatch.id, name: fixtureBatch.name, createdAt: fixtureBatch.createdAt, samples: 3, files: 3 }]),
      get: vi.fn(async () => fixtureBatch),
      drop: vi.fn(async () => fixtureBatch),
    } as unknown as HplcAPI;

    const signal = new AbortController().signal;
    const conversation: ResearchConversation = {
      id: "chat-hplc", projectID: "work", title: "HPLC 分析", createdAt: 1, updatedAt: 1, draft: "",
      mode: "workspace", messages: [], context: { kind: "hplc", sourceID: fixtureBatch.id, title: fixtureBatch.name, namespace: "hplc" },
    };

    const boundText = await inspectBoundContext(
      conversation,
      [{ id: "work", name: "光催化项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] }],
      [],
      { hplc: hplcAPI } as never,
      signal,
    );
    expect(boundText).toContain("2025秋季光反应");
    expect(boundText).toContain("325B-A-1");

    const listed = await executeSkillAnalysisTool(call("list_hplc_batches", {}), conversation, undefined, signal, { hplcAPI });
    expect(JSON.parse(listed).count).toBe(1);

    const readBatch = await executeSkillAnalysisTool(call("read_hplc_batch", { group: "325B" }), conversation, undefined, signal, { hplcAPI });
    expect(readBatch).toContain("325B-A-1");

    const plotted = await executeSkillAnalysisTool(
      call("plot_hplc_curve", { prompt: "生成二苯甲醇的产率随着各个pdf编号的曲线" }),
      conversation,
      undefined,
      signal,
      { hplcAPI },
    );
    const receipt = extractHplcBatchReceipt("plot_hplc_curve", plotted);
    expect(receipt).toBeDefined();
    expect(receipt?.batchID).toBe("batch-2025");
    expect(receipt?.sampleCount).toBe(3);
    expect(receipt?.quantifiedCount).toBe(3);
    expect(receipt?.spec?.xAxis).toBe("file");
    expect(receipt?.spec?.series[0]?.metric).toBe("yieldPct");

    const droppedOutcome = await importAndAnalyzeHplcUploads({
      uploads: [{ path: "2025_autumn.rar", bytes: new Uint8Array([82, 97, 114, 33]) }],
      prompt: "对比二苯甲醇和四苯基乙二醇产率随样品编号变化曲线",
      hplcAPI,
      signal,
    });
    expect(hplcAPI.drop).toHaveBeenCalledTimes(1);
    expect(droppedOutcome.batchResult.batchID).toBe("batch-2025");
    expect(droppedOutcome.batchResult.spec?.series.length).toBeGreaterThanOrEqual(2);
    expect(droppedOutcome.markdown).toContain("2025秋季光反应");
  });
});
