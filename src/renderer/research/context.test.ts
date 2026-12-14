import { describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper, PaperFolder } from "../../shared/models";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import {
  clampAIDockWidth,
  DEFAULT_AI_DOCK_WIDTH,
  defaultDockContextForWorkspace,
  MAX_AI_DOCK_WIDTH,
  MIN_AI_DOCK_WIDTH,
} from "../modules/ai-dock";
import {
  inspectBoundContext,
  RESEARCH_TOOL_SPECIFICATION,
  researchToolTitle,
  resolveOpenWorkspaceTarget,
} from "./context";
import {
  executeProjectFolderTool,
  OPEN_NATURAL_LANGUAGE_TOOL_SPEC,
} from "./openSkillCatalog";
import { createResearchToolRunner } from "./researchToolRunner";
import {
  executeTerminalTool,
  getFocusedTerminalSessionID,
  parseTerminalCommandReceipt,
  setFocusedTerminalSessionID,
} from "./terminalTools";
import { contextKindTitle, workspaceForContext, type ResearchToolCall } from "./types";

const project = { id: "p", name: "项目P" };
const assets = [
  { id: "data-a", namespace: "analysis", title: "测量表", updatedAt: 1 },
  { id: "spectrum-a", namespace: "spectroscopy", title: "IR", updatedAt: 1 },
  { id: "note-a", namespace: "notes", title: "笔记", updatedAt: 1 },
];
const call = (args: Record<string, unknown>, tool = "open_workspace"): ResearchToolCall => ({
  action: "tool",
  tool,
  arguments: args,
});

it("reads the selected reaction project with simulation and measured data labelled", async () => {
  const reaction = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
  const get = vi.fn(async () => reaction);
  const api = { reaction: { get } } as unknown as IlluminateAPI;
  const context = await inspectBoundContext(
    {
      id: "conversation",
      projectID: project.id,
      title: "新对话",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
      context: { kind: "reaction", sourceID: reaction.id, title: reaction.name },
    },
    [{ ...project, createdAt: 1, updatedAt: 1, paperFolderIDs: [] }],
    [],
    api,
    new AbortController().signal,
  );
  expect(get).toHaveBeenCalledExactlyOnceWith(reaction.id);
  expect(context).toContain('"demoProject": true');
  expect(context).toContain('"executionMode": "simulation"');
  expect(context).toContain('"yieldPct"');
  expect(context).not.toContain('"conversionPct"');
  expect(context).not.toContain('"rawOutput"');
});

describe("research workspace navigation targets", () => {
  it("infers a module's real namespace when the model only provides workspace and id", () => {
    expect(
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: "data-a" }),
        project,
        assets,
        [],
      ),
    ).toEqual({
      workspace: "analysis",
      id: "data-a",
      namespace: "analysis",
      context: {
        kind: "data",
        sourceID: "data-a",
        title: "测量表",
        namespace: "analysis",
      },
    });
  });

  it("rejects a valid resource routed to the wrong module and nonexistent targets", () => {
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({
          workspace: "analysis",
          namespace: "spectroscopy",
          id: "spectrum-a",
        }),
        project,
        assets,
        [],
      ),
    ).toThrow("不匹配");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: "missing" }),
        project,
        assets,
        [],
      ),
    ).toThrow("没有此资源");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: 17 }),
        project,
        assets,
        [],
      ),
    ).toThrow();
  });

  it("resolves notes within the project page and prevents unsupported knowledge-node selection", () => {
    expect(
      resolveOpenWorkspaceTarget(
        call({ workspace: "projects", id: "note-a" }),
        project,
        assets,
        [],
      ).namespace,
    ).toBe("notes");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "concepts", id: "data-a" }),
        project,
        assets,
        [],
      ),
    ).toThrow("请指定本项目实际保存的引用网络标识");
  });

  it("validates real library paper IDs without dispatching a project-file event", () => {
    const target = resolveOpenWorkspaceTarget(
      call({ workspace: "library", id: "paper-a" }),
      project,
      [],
      [{ id: "paper-a", title: "论文A" }],
    );
    expect(target.namespace).toBeUndefined();
    expect(target.context).toEqual({
      kind: "paper",
      sourceID: "paper-a",
      title: "论文A",
    });
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "library", id: "missing" }),
        project,
        [],
        [],
      ),
    ).toThrow("没有此论文");
  });

  it("supports terminal workspace navigation with optional session context binding", () => {
    expect(contextKindTitle("terminal")).toBe("终端");
    expect(workspaceForContext({ kind: "terminal", sourceID: "terminal", title: "终端" })).toBe(
      "terminal",
    );
    expect(
      resolveOpenWorkspaceTarget(call({ workspace: "terminal" }), project, [], []),
    ).toEqual({ workspace: "terminal" });
    expect(
      resolveOpenWorkspaceTarget(
        call({ workspace: "terminal", id: "sess-1" }),
        project,
        [],
        [],
      ),
    ).toEqual({
      workspace: "terminal",
      id: "sess-1",
      namespace: "terminal",
      context: {
        kind: "terminal",
        sourceID: "sess-1",
        title: "终端",
        namespace: "terminal",
      },
    });
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "terminal", namespace: "analysis" }),
        project,
        [],
        [],
      ),
    ).toThrow("不匹配");
  });
});

describe("live terminal AI tools and bound terminal context", () => {
  it("inspects active terminal sessions and recent screen output in bound context", async () => {
    setFocusedTerminalSessionID("ps-1");
    const api = {
      projectFiles: {
        getLocalFolder: vi.fn(async () => "D:\\labs\\photoreaction"),
      },
      terminal: {
        listSessions: vi.fn(async () => [
          {
            id: "ps-1",
            type: "local" as const,
            shell: "powershell" as const,
            title: "PowerShell",
            location: "D:\\labs\\photoreaction",
            state: "ready" as const,
          },
        ]),
        readOutput: vi.fn(async () => ({
          id: "ps-1",
          state: "ready",
          output: "PS D:\\labs\\photoreaction> python --version\nPython 3.12.4",
        })),
      },
    } as unknown as IlluminateAPI;

    const summary = await inspectBoundContext(
      {
        id: "conv-term",
        projectID: project.id,
        title: "终端对话",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "workspace",
        messages: [],
        context: { kind: "terminal", sourceID: "terminal", title: "终端" },
      },
      [{ ...project, createdAt: 1, updatedAt: 1, paperFolderIDs: [] }],
      [],
      api,
      new AbortController().signal,
    );

    expect(summary).toContain("D:\\labs\\photoreaction");
    expect(summary).toContain('"focused": true');
    expect(summary).toContain("Python 3.12.4");
    setFocusedTerminalSessionID(undefined);
  });

  it("executes live terminal commands defaulting to focused tab and project local folder", async () => {
    setFocusedTerminalSessionID("tab-focus");
    const open = vi.fn(async () => undefined);
    const execute = vi.fn(async (req) => ({
      sessionID: req.id ?? "auto-1",
      shell: req.shell ?? "powershell",
      command: req.command,
      output: "total 4 files\n",
      exitCode: 0,
      timedOut: false,
    }));
    const listSessions = vi.fn(async () => [
      {
        id: "tab-focus",
        type: "local" as const,
        shell: "powershell" as const,
        title: "PowerShell 1",
        state: "ready" as const,
      },
    ]);
    const readOutput = vi.fn(async (id: string) => ({
      id,
      state: "ready",
      output: "total 4 files\n",
    }));
    const projectFiles = {
      getLocalFolder: vi.fn(async () => "D:\\workspace\\chem"),
    };
    const signal = new AbortController().signal;

    // Read-only mode blocks execution
    await expect(
      executeTerminalTool(call({ command: "dir" }, "terminal_run_command"), {
        projectID: "p",
        mode: "readOnly",
        terminal: { execute, listSessions },
        projectFiles,
        signal,
      }),
    ).rejects.toThrow("只读");

    // Workspace mode executes on focused tab with default project cwd
    const execJSON = await executeTerminalTool(
      call({ command: "Get-ChildItem" }, "terminal_run_command"),
      {
        projectID: "p",
        mode: "workspace",
        terminal: { open, execute, listSessions, readOutput },
        projectFiles,
        signal,
      },
    );
    expect(execute).toHaveBeenCalledWith({
      id: "tab-focus",
      cwd: "D:\\workspace\\chem",
      command: "Get-ChildItem",
    });
    const receipt = parseTerminalCommandReceipt("terminal_run_command", execJSON);
    expect(receipt).toEqual({
      kind: "terminal_exec",
      sessionID: "tab-focus",
      shell: "powershell",
      command: "Get-ChildItem",
      exitCode: 0,
      timedOut: false,
      output: "total 4 files\n",
    });

    // Opening a new CMD session defaults cwd to bound local folder and updates focused tab
    const openedJSON = await executeTerminalTool(
      call({ shell: "cmd" }, "terminal_open_session"),
      {
        projectID: "p",
        mode: "workspace",
        terminal: { open, execute, listSessions, readOutput },
        projectFiles,
        signal,
      },
    );
    const opened = JSON.parse(openedJSON);
    expect(open).toHaveBeenCalledWith({
      id: opened.sessionID,
      type: "local",
      shell: "cmd",
      cwd: "D:\\workspace\\chem",
    });
    expect(getFocusedTerminalSessionID()).toBe(opened.sessionID);

    // Read output defaults to focused tab
    const outputJSON = await executeTerminalTool(call({}, "terminal_read_output"), {
      projectID: "p",
      mode: "readOnly",
      terminal: { open, execute, listSessions, readOutput },
      projectFiles,
      signal,
    });
    expect(JSON.parse(outputJSON).output).toContain("total 4 files");
    setFocusedTerminalSessionID(undefined);
  });
});

describe("open natural-language skill catalog and project/folder tools", () => {
  it("exposes all open natural-language skills and tool titles", () => {
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("terminal_run_command");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("get_project_local_folder");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("assign_folder_to_project");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("plot_hplc_curve");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("citation_compare");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("analyze_molecule");
    expect(RESEARCH_TOOL_SPECIFICATION).toContain("terminal_run_command");
    expect(researchToolTitle("terminal_run_command")).toBe("执行终端命令行");
    expect(researchToolTitle("assign_folder_to_project")).toBe("关联文献文件夹到项目");
  });

  it("queries bound local folders and links literature folders to projects via natural-language tools", async () => {
    const folders: PaperFolder[] = [
      { id: "f-photo", name: "光反应文献" },
      { id: "f-cat", name: "催化剂设计" },
    ];
    const papers: Paper[] = [
      {
        id: "paper-1",
        filename: "1.pdf",
        title: "Benzophenone Photoreduction",
        pageCount: 6,
        addedAt: 1,
        lastPage: 0,
        isFavorite: false,
        bookmarks: [],
        messages: [],
        notes: "",
        reports: {},
        folderID: "f-photo",
      },
    ];
    let projectState = [
      { id: "p", name: "光催化项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] as string[] },
    ];
    const setPaperFolders = vi.fn(async (id: string, folderIDs: string[]) => {
      const updated = { ...projectState[0], id, paperFolderIDs: folderIDs };
      projectState = [updated];
      return updated;
    });
    const signal = new AbortController().signal;

    const localInfo = JSON.parse(
      await executeProjectFolderTool(call({}, "get_project_local_folder"), {
        projectID: "p",
        mode: "workspace",
        projects: { projects: projectState, setPaperFolders },
        getCurrentProjects: () => projectState,
        papers,
        folders,
        projectFiles: {
          getLocalFolder: vi.fn(async () => "D:\\data\\2025_autumn"),
          listLocal: vi.fn(async () => [
            {
              name: "325B-A-1.pdf",
              relativePath: "325B-A-1.pdf",
              kind: "file" as const,
              size: 4096,
              updatedAt: 100,
            },
          ]),
        },
        signal,
      }),
    );
    expect(localInfo.bound).toBe(true);
    expect(localInfo.localFolder).toBe(".");
    expect(JSON.stringify(localInfo)).not.toContain("2025_autumn");
    expect(localInfo.entryCount).toBe(1);

    const assigned = JSON.parse(
      await executeProjectFolderTool(
        call({ folderId: "光反应文献", linked: true }, "assign_folder_to_project"),
        {
          projectID: "p",
          mode: "workspace",
          projects: { projects: projectState, setPaperFolders },
          getCurrentProjects: () => projectState,
          papers,
          folders,
          signal,
        },
      ),
    );
    expect(assigned.linked).toBe(true);
    expect(assigned.paperFolderIDs).toEqual(["f-photo"]);
    expect(setPaperFolders).toHaveBeenCalledWith("p", ["f-photo"]);

    // Verify createResearchToolRunner dispatches terminal & folder tools cleanly even without a /skill prefix
    const runner = createResearchToolRunner({
      conversation: {
        id: "nl-conv",
        projectID: "p",
        title: "新对话",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "workspace",
        messages: [],
      },
      question: "查看文献文件夹列表",
      currentOptions: {
        projects: {
          projects: projectState,
          create: vi.fn(),
          setPaperFolders,
        },
        papers,
        folders,
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => projectState,
      getConversation: () => undefined,
      persist: vi.fn(async () => undefined),
      api: {} as IlluminateAPI,
      signal,
      sessionID: "msg-1",
      citations: [],
    });
    const listedFolders = JSON.parse(await runner(call({}, "list_literature_folders")));
    expect(listedFolders.folderCount).toBe(2);
    expect(listedFolders.folders[0].linkedToCurrentProject).toBe(true);
  });
});

describe("WorkspaceAIDock width clamping and default workspace contexts", () => {
  it("clamps resizable dock width between 300px and 660px with 370px default", () => {
    expect(DEFAULT_AI_DOCK_WIDTH).toBe(370);
    expect(clampAIDockWidth(180)).toBe(MIN_AI_DOCK_WIDTH);
    expect(clampAIDockWidth(920)).toBe(MAX_AI_DOCK_WIDTH);
    expect(clampAIDockWidth(420.4)).toBe(420);
    expect(clampAIDockWidth(Number.NaN)).toBe(DEFAULT_AI_DOCK_WIDTH);
  });

  it("derives workspace-aware default bound context for terminal, knowledge network, folders, and projects", () => {
    expect(
      defaultDockContextForWorkspace({
        workspace: "terminal",
        projectID: "p",
        projectName: "项目P",
      }),
    ).toMatchObject({ kind: "terminal", sourceID: "terminal" });

    expect(
      defaultDockContextForWorkspace({
        workspace: "concepts",
        projectID: "p",
        projectName: "项目P",
      }),
    ).toMatchObject({ kind: "knowledge", sourceID: "library" });

    expect(
      defaultDockContextForWorkspace({
        workspace: "library",
        projectID: "p",
        projectName: "项目P",
        activeFolderID: "f-1",
        activeFolderName: "光催化",
      }),
    ).toMatchObject({ kind: "folder", sourceID: "f-1", title: "光催化" });

    expect(
      defaultDockContextForWorkspace({
        workspace: "hplc",
        projectID: "p",
        projectName: "项目P",
      }),
    ).toMatchObject({ kind: "project", sourceID: "p", title: "项目P" });
  });
});
