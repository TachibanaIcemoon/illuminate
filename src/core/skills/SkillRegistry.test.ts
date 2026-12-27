import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Sidebar } from "../../renderer/components/Sidebar";
import {
  EXPERIMENT_SUBPAGE_IDS,
  PREVIEW_SUBPAGE_IDS,
  SPECTRUM_SUBPAGE_IDS,
} from "../../shared/unified-skills/types";
import {
  SKILL_ROUTE_NAV_EVENT,
  dispatchSkillRouteNavigate,
  persistSkillRouteState,
  resolveActiveNavigationForWorkspace,
  resolveLegacyRouteRedirect,
  restoreSkillRouteState,
  subscribeSkillRouteNavigate,
  type SkillRouteDetail,
} from "../navigation";
import {
  SkillExecutionCancelledError,
  SkillLifecycleTracker,
  SkillMissingExecutorError,
  SkillNotFoundError,
  SkillPayloadValidationError,
  SkillPermissionError,
  SkillRegistry,
  SkillRuntime,
  createSkillProvenance,
  skillRegistry,
  skillRuntime,
  type SkillContext,
  type SkillManifest,
} from "./index";

function installMockWindow(initialSearch = "") {
  const storage = new Map<string, string>();
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const locationState = {
    href: `https://illuminate.local/${initialSearch}`,
    search: initialSearch,
  };

  const mockWindow = {
    location: locationState,
    history: {
      state: null,
      replaceState(_data: unknown, _unused: string, url?: string | URL | null) {
        if (!url) return;
        const parsed = new URL(String(url), "https://illuminate.local/");
        locationState.href = parsed.toString();
        locationState.search = parsed.search;
      },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storage.set(key, val);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => {
        storage.clear();
      },
    },
    addEventListener(type: string, handler: (event: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(handler);
    },
    removeEventListener(type: string, handler: (event: Event) => void) {
      listeners.get(type)?.delete(handler);
    },
    dispatchEvent(event: Event) {
      for (const handler of listeners.get(event.type) ?? []) {
        handler(event);
      }
      return true;
    },
  };

  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  if (typeof globalThis.CustomEvent === "undefined") {
    class PolyfillCustomEvent<T = unknown> extends Event {
      readonly detail: T;
      constructor(type: string, init?: CustomEventInit<T>) {
        super(type);
        this.detail = init?.detail as T;
      }
    }
    Object.defineProperty(globalThis, "CustomEvent", {
      value: PolyfillCustomEvent,
      configurable: true,
      writable: true,
    });
  }

  return { mockWindow, storage, locationState };
}

afterEach(() => {
  if ("window" in globalThis) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete (globalThis as Record<string, unknown>).window;
  }
});

describe("Unified SkillRegistry & 3-Level Navigation Auto-Generation", () => {
  it("1. registers Explore, Data including Calculator, and Experiment subskills without standalone HPLC", () => {
    const groups = skillRegistry.getNavigationGroups();

    expect(groups.explore.map((s) => s.id)).toEqual([
      "experiment",
      "literature",
      "draw",
      "model",
    ]);
    expect(groups.data.map((s) => s.id)).toEqual([
      "preview",
      "data",
      "spectrum",
      "structure",
      "wavefunction",
      "calculator",
    ]);
    expect(groups.data.some((s) => s.id === "hplc")).toBe(false);

    const subskills = skillRegistry.listByCategory("experiment-subskill");
    expect(subskills.map((s) => s.id)).toEqual([
      "design",
      "separate",
      "optimization",
    ]);
  });

  it("2. auto-generates exact Level-3 subpages for multi-page skills and empty children for simple skills", () => {
    const experiment = skillRegistry.get("experiment")!;
    const literature = skillRegistry.get("literature")!;
    const preview = skillRegistry.get("preview")!;
    const spectrum = skillRegistry.get("spectrum")!;

    expect(experiment.children.map((c) => c.id)).toEqual([
      ...EXPERIMENT_SUBPAGE_IDS,
    ]);
    expect(
      experiment.children.find((c) => c.id === "design")?.subskillId,
    ).toBe("design");
    expect(
      experiment.children.find((c) => c.id === "separate")?.subskillId,
    ).toBe("separate");
    expect(
      experiment.children.find((c) => c.id === "optimization")?.subskillId,
    ).toBe("optimization");

    expect(literature.children.map((c) => c.id)).toEqual([
      "search",
      "lookup",
      "fulltext",
      "citations",
    ]);

    expect(preview.children.map((c) => c.id)).toEqual([
      ...PREVIEW_SUBPAGE_IDS,
    ]);

    expect(spectrum.children.map((c) => c.id)).toEqual([
      ...SPECTRUM_SUBPAGE_IDS,
    ]);

    for (const simpleId of [
      "draw",
      "model",
      "data",
      "structure",
      "wavefunction",
      "calculator",
    ]) {
      expect(skillRegistry.get(simpleId)?.children).toEqual([]);
    }
  });

  it("3. preserves canonical navigation order when an existing skill manifest is re-registered", () => {
    const registry = new SkillRegistry();
    const originalSpectrum = registry.get("spectrum")!;
    registry.register({
      ...originalSpectrum,
      version: "1.2.0",
    });

    expect(registry.getNavigationGroups().data.map((s) => s.id)).toEqual([
      "preview",
      "data",
      "spectrum",
      "structure",
      "wavefunction",
      "calculator",
    ]);
    expect(registry.get("spectrum")?.version).toBe("1.2.0");
  });

  it("4. resolves /hplc hidden legacy redirect transparently to Spectrum -> hplc-analysis (/spectrum/hplc)", () => {
    const cmdResolved = skillRegistry.resolveCommand("/hplc 汇总当前批次产率");
    expect(cmdResolved).toMatchObject({
      skillId: "spectrum",
      workspace: "spectroscopy",
      subpageId: "hplc-analysis",
      canonicalRoute: "/spectrum/hplc",
      matchedBy: "hidden-alias",
      isLegacyRedirect: true,
    });

    const routeResolved = skillRegistry.resolveRoute("/hplc");
    expect(routeResolved).toMatchObject({
      skillId: "spectrum",
      workspace: "spectroscopy",
      subpageId: "hplc-analysis",
      canonicalRoute: "/spectrum/hplc",
      isLegacyRedirect: true,
    });

    const directSubpage = skillRegistry.resolveRoute("/spectrum/hplc");
    expect(directSubpage).toMatchObject({
      skillId: "spectrum",
      workspace: "spectroscopy",
      subpageId: "hplc-analysis",
      canonicalRoute: "/spectrum/hplc",
      isLegacyRedirect: false,
    });

    const altSubpage = skillRegistry.resolveRoute("/spectrum/hplc-analysis");
    expect(altSubpage).toMatchObject({
      skillId: "spectrum",
      workspace: "spectroscopy",
      subpageId: "hplc-analysis",
      isLegacyRedirect: false,
    });
  });

  it("5. resolves /research & /reaction -> experiment and /molecule -> structure", () => {
    expect(skillRegistry.resolveCommand("/research 调研反应机理")).toMatchObject({
      skillId: "experiment",
      workspace: "experiment",
      subpageId: "overview",
      isLegacyRedirect: true,
    });
    expect(skillRegistry.resolveCommand("/reaction 推荐下一轮条件")).toMatchObject({
      skillId: "experiment",
      workspace: "experiment",
      subpageId: "overview",
      isLegacyRedirect: true,
    });
    expect(skillRegistry.resolveCommand("/molecule 计算轨迹 RMSD")).toMatchObject({
      skillId: "structure",
      workspace: "molecules",
      canonicalRoute: "/structure",
      isLegacyRedirect: true,
    });
    expect(skillRegistry.resolveRoute("/molecule")).toMatchObject({
      skillId: "structure",
      workspace: "molecules",
      isLegacyRedirect: true,
    });
  });

  it("6. enforces callableBy permissions via canInvoke and validates upstream skill dependencies", () => {
    expect(skillRegistry.canInvoke("user", "design")).toBe(true);
    expect(skillRegistry.canInvoke("experiment", "design")).toBe(true);
    expect(skillRegistry.canInvoke("optimization", "design")).toBe(true);
    expect(skillRegistry.canInvoke("optimization", "spectrum")).toBe(true);

    expect(skillRegistry.canInvoke("draw", "design")).toBe(false);
    expect(skillRegistry.canInvoke("untrusted-agent", "optimization")).toBe(
      false,
    );
    expect(skillRegistry.canInvoke("", "spectrum")).toBe(false);
    expect(skillRegistry.canInvoke("user", "nonexistent-skill")).toBe(false);

    const canonicalValidation = skillRegistry.validateDependencies();
    expect(canonicalValidation.valid).toBe(true);
    expect(canonicalValidation.issues).toEqual([]);

    const customRegistry = new SkillRegistry({ preloadDefaults: false });
    const brokenManifest: SkillManifest = {
      id: "broken-bo",
      name: "Broken BO",
      description: "Depends on missing upstream skill",
      category: "experiment-subskill",
      route: "/broken-bo",
      workspace: "experiment",
      icon: "chart",
      version: "1.0.0",
      status: "development",
      commands: ["/broken-bo"],
      children: [],
      capabilities: ["test"],
      callableBy: ["user"],
      dependencies: ["missing-upstream", "broken-bo"],
    };
    customRegistry.register(brokenManifest);
    const brokenValidation = customRegistry.validateDependencies();
    expect(brokenValidation.valid).toBe(false);
    expect(brokenValidation.issues).toHaveLength(2);
    expect(brokenValidation.issues.map((i) => i.reason)).toEqual([
      "missing",
      "self-dependency",
    ]);
  });
});

describe("SkillRuntime.execute & SkillLifecycleTracker", () => {
  const baseContext: SkillContext = {
    projectId: "proj-hmf-01",
    experimentId: "exp-001",
    taskId: "task-001",
    callerId: "experiment",
  };

  it("7. executes structured JSON payloads, attaches provenance, and records full lifecycle transitions", async () => {
    const registry = new SkillRegistry();
    const lifecycle = new SkillLifecycleTracker();
    const runtime = new SkillRuntime(registry, lifecycle);

    registry.setExecutor("design", async (action, payload, ctx) => ({
      success: true,
      skillId: "design",
      action,
      status: "completed",
      data: {
        designId: "doe-1",
        projectId: ctx.projectId,
        method: payload.method ?? "latin_hypercube",
        runCount: 8,
      },
      summary: "Generated 8-run Latin Hypercube initial DoE matrix.",
      provenance: [
        createSkillProvenance({
          sourceType: "doe-matrix",
          sourceId: "doe-1",
          label: "Initial LHS DoE Matrix",
        }),
      ],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 5,
    }));

    const result = await runtime.execute<{
      designId: string;
      runCount: number;
    }>(
      "design",
      "generate_doe",
      {
        title: "HMF to DFF Oxidation Round 1",
        method: "latin_hypercube",
        factors: [
          { key: "temp_c", min: 60, max: 110 },
          { key: "time_h", min: 2, max: 10 },
        ],
      },
      baseContext,
    );

    expect(result.success).toBe(true);
    expect(result.status).toBe("completed");
    expect(result.data.designId).toBe("doe-1");
    expect(result.data.runCount).toBe(8);
    expect(result.provenance.length).toBeGreaterThanOrEqual(2);
    expect(result.provenance.map((p) => p.sourceType)).toEqual(
      expect.arrayContaining(["doe-matrix", "skill"]),
    );

    const history = runtime.getExecutionHistory("proj-hmf-01");
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      skillId: "design",
      action: "generate_doe",
      callerId: "experiment",
      status: "completed",
    });
    expect(history[0]?.transitions.map((t) => t.to)).toEqual([
      "pending",
      "running",
      "completed",
    ]);
  });

  it("8. strictly prohibits raw natural-language string payloads and unstructured prompt-concatenation blobs", async () => {
    const registry = new SkillRegistry();
    const lifecycle = new SkillLifecycleTracker();
    const runtime = new SkillRuntime(registry, lifecycle);

    registry.setExecutor("design", async (action) => ({
      success: true,
      skillId: "design",
      action,
      status: "completed",
      data: { ok: true },
      summary: "ok",
      provenance: [],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
    }));

    // Raw string cast as payload MUST be rejected immediately
    await expect(
      runtime.execute(
        "design",
        "generate_doe",
        "帮我用自然语言直接拼接上一步智能体输出字符串" as unknown as Record<
          string,
          unknown
        >,
        baseContext,
      ),
    ).rejects.toThrow(SkillPayloadValidationError);

    // Array payload MUST be rejected
    await expect(
      runtime.execute(
        "design",
        "generate_doe",
        ["temp", "time"] as unknown as Record<string, unknown>,
        baseContext,
      ),
    ).rejects.toThrow(SkillPayloadValidationError);

    // Disguised prompt-concatenation dump key MUST be rejected
    await expect(
      runtime.execute(
        "design",
        "generate_doe",
        {
          rawPromptConcatenation:
            "Agent Literature said: ... Now Agent Design do: ...",
        },
        baseContext,
      ),
    ).rejects.toThrow(SkillPayloadValidationError);
  });

  it("9. rejects raw string executor outputs, unauthorized callers, unknown skills, and missing executors", async () => {
    const registry = new SkillRegistry();
    const lifecycle = new SkillLifecycleTracker();
    const runtime = new SkillRuntime(registry, lifecycle);

    await expect(
      runtime.execute("unknown-skill", "run", { a: 1 }, baseContext),
    ).rejects.toThrow(SkillNotFoundError);

    await expect(
      runtime.execute("separate", "plan_column", { crudeMassMg: 250 }, baseContext),
    ).rejects.toThrow(SkillMissingExecutorError);

    registry.setExecutor("separate", async (action) => ({
      success: true,
      skillId: "separate",
      action,
      status: "completed",
      data: "raw-unstructured-markdown-string" as unknown,
      summary: "bad output",
      provenance: [],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
    }));

    // Unauthorized caller ("draw" is not in separate.callableBy)
    await expect(
      runtime.execute(
        "separate",
        "plan_column",
        { crudeMassMg: 250 },
        { ...baseContext, callerId: "draw" },
      ),
    ).rejects.toThrow(SkillPermissionError);

    // Authorized caller, but executor returned raw string instead of JSON object
    await expect(
      runtime.execute(
        "separate",
        "plan_column",
        { crudeMassMg: 250 },
        baseContext,
      ),
    ).rejects.toThrow(SkillPayloadValidationError);
  });

  it("10. supports pause, resume, waiting_approval, and cancel control tokens in SkillLifecycle", async () => {
    const lifecycle = new SkillLifecycleTracker();
    const { record, token } = lifecycle.createExecution({
      skillId: "optimization",
      action: "suggest_batch",
      payload: { batchSize: 4 },
      context: baseContext,
    });

    lifecycle.markRunning(record.executionId);
    lifecycle.pause(record.executionId, "User paused workflow");
    expect(token.isPaused).toBe(true);
    expect(lifecycle.getRecord(record.executionId)?.status).toBe("paused");

    let resumed = false;
    const waitPromise = token.waitIfPaused().then(() => {
      resumed = true;
    });
    expect(resumed).toBe(false);

    lifecycle.resume(record.executionId, "User resumed workflow");
    await waitPromise;
    expect(resumed).toBe(true);

    lifecycle.markWaitingApproval(
      record.executionId,
      "Awaiting chemist review of BO candidates",
    );
    expect(token.isWaitingApproval).toBe(true);

    const cancelWait = token.waitIfPaused();
    lifecycle.cancel(record.executionId, "Aborted campaign");
    await expect(cancelWait).rejects.toThrow(SkillExecutionCancelledError);
    expect(lifecycle.getRecord(record.executionId)?.status).toBe("failed");

    // Default registered Literature wrapper skill works via singleton skillRuntime
    const litResult = await skillRuntime.execute<{
      query: string;
      records: unknown[];
    }>(
      "literature",
      "search_priors",
      { query: "HMF selective oxidation to DFF" },
      baseContext,
    );
    expect(litResult.success).toBe(true);
    expect(litResult.data.query).toBe("HMF selective oxidation to DFF");
  });
});

describe("3-Level Routing, URL + localStorage Persistence, and Registry-Driven Sidebar", () => {
  it("11. persists and restores active skill, L3 subpage, and project context across refreshes & legacy URL redirects", () => {
    const { locationState } = installMockWindow();

    const receivedEvents: SkillRouteDetail[] = [];
    const unsubscribe = subscribeSkillRouteNavigate((detail) => {
      receivedEvents.push(detail);
    });

    // Legacy "hplc" dispatch normalizes to spectrum -> hplc-analysis
    dispatchSkillRouteNavigate({ skillId: "hplc" });
    expect(receivedEvents).toEqual([
      { skillId: "spectrum", subpageId: "hplc-analysis" },
    ]);
    unsubscribe();
    expect(SKILL_ROUTE_NAV_EVENT).toBe("illuminate:skill-route-navigate");

    persistSkillRouteState({
      projectId: "proj-alpha",
      workspace: "experiment",
      skillId: "experiment",
      subpageId: "optimization",
      activeSubpages: {
        experiment: "optimization",
        spectrum: "chromatogram",
      },
    });

    expect(locationState.search).toContain("workspace=experiment");
    expect(locationState.search).toContain("subpage=optimization");

    // Simulate switching to a second project with its own L3 context
    persistSkillRouteState({
      projectId: "proj-beta",
      workspace: "spectroscopy",
      skillId: "spectrum",
      subpageId: "peak-integration",
    });

    // Clear URL query to verify per-project localStorage restoration
    locationState.search = "";
    const restoredAlpha = restoreSkillRouteState("proj-alpha");
    expect(restoredAlpha).toMatchObject({
      projectId: "proj-alpha",
      workspace: "experiment",
      skillId: "experiment",
      subpageId: "optimization",
    });
    expect(restoredAlpha?.activeSubpages.spectrum).toBe("chromatogram");

    const restoredBeta = restoreSkillRouteState("proj-beta");
    expect(restoredBeta).toMatchObject({
      projectId: "proj-beta",
      workspace: "spectroscopy",
      skillId: "spectrum",
      subpageId: "peak-integration",
    });

    // Simulate browser refresh on legacy `?workspace=hplc`
    locationState.search = "?workspace=hplc";
    const legacyRedirected = restoreSkillRouteState("proj-alpha");
    expect(legacyRedirected).toMatchObject({
      workspace: "spectroscopy",
      skillId: "spectrum",
      subpageId: "hplc-analysis",
    });

    expect(resolveLegacyRouteRedirect({workspace:"research"})).toEqual({workspace:"research",isRedirected:false});
    expect(resolveLegacyRouteRedirect({route:"/research"})).toMatchObject({workspace:"experiment",isRedirected:true});
    expect(resolveLegacyRouteRedirect({ route: "/hplc" })).toMatchObject({
      workspace: "spectroscopy",
      skillId: "spectrum",
      subpageId: "hplc-analysis",
      isRedirected: true,
    });

    expect(
      resolveActiveNavigationForWorkspace("spectroscopy", {
        activeSubpages: { spectrum: "calibration" },
      }),
    ).toMatchObject({
      category: "data",
      subpageId: "calibration",
    });
  });

  it("12. keeps the toolbox collapsed across workspaces and retains the Preview folders and HPLC shortcut", () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        workspace: "library",
        compact: false,
        activeFolderID: "folder-cat",
        folders: [{ id: "folder-cat", name: "光催化专题文件夹" }],
        isPreview: false,
        projects: [],
        selectedProjectID: "default",
        projectsReady: true,
        conversations: [],
        activeSkillSubpages: {
          experiment: "workflow",
          spectrum: "hplc-analysis",
        },
        onNavigate: () => undefined,
        onQuickFind: () => undefined,
        onTool: () => undefined,
        onOpenSettings: () => undefined,
        onCreateFolder: () => undefined,
        onEditFolder: () => undefined,
        onNewConversation: () => undefined,
        onSelectConversation: () => undefined,
        onEditConversation: () => undefined,
      }),
    );

    expect(html).toContain('aria-label="搜索对话和工具"');
    expect(html).toContain('aria-label="打开工具箱"');
    expect(html).toContain('aria-controls="sidebar-tools"');
    expect(html).toContain('data-category-toggle="projects"');
    expect(html).not.toContain('data-category-toggle="explore"');
    expect(html).not.toContain('data-category-toggle="data"');
    expect(html).toMatch(/id="sidebar-tools"[^>]*inert/);
    expect(html).not.toContain('class="quick-find"');
    // The active page is highlighted, without forcing the tree open.
    expect(html).toContain('data-skill-button="preview"');
    expect(html).toContain('data-skill-button="data"');
    expect(html).toContain('data-skill-button="spectrum"');
    expect(html).toContain('data-skill-button="structure"');
    expect(html).toContain('data-skill-button="wavefunction"');
    expect(html).toContain('data-skill-button="calculator"');

    // No standalone HPLC L2 button in Sidebar!
    expect(html).not.toContain('data-skill-button="hplc"');
    expect(html).toContain('data-tool="hplc"');
    // HPLC Analysis exists as L3 subpage inside Spectrum
    expect(html).toContain('data-subpage-id="hplc-analysis"');

    // Preview L3 includes PDF 阅读器, 收藏文献, 创建文件夹, dynamic folder, and 知识网络
    expect(html).toContain("PDF 阅读器");
    expect(html).toContain("收藏文献");
    expect(html).toContain("创建文件夹");
    expect(html).toContain("光催化专题文件夹");
    expect(html).toContain("知识网络");

    expect(html).not.toContain('data-skill-toggle="data"');
    expect(html).not.toContain('data-skill-toggle="structure"');
    expect(html).toContain('data-skill-toggle="preview" aria-expanded="false"');
  });
});
