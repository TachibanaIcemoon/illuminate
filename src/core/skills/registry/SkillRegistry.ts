import { dataManifest } from "../../../skills/data/data/manifest";
import { calculatorManifest } from "../../../skills/data/calculator/manifest";
import { previewManifest } from "../../../skills/data/preview/manifest";
import { structureManifest } from "../../../skills/data/structure/manifest";
import { wavefunctionManifest } from "../../../skills/data/wavefunction/manifest";
import { drawManifest } from "../../../skills/explore/draw/manifest";
import { literatureManifest } from "../../../skills/explore/literature/manifest";
import { modelManifest } from "../../../skills/explore/model/manifest";
import type {
  RegisteredSkillEntry,
  ResolvedSkillRoute,
  SkillCategory,
  SkillDependencyValidationIssue,
  SkillDependencyValidationResult,
  SkillExecutorFn,
  SkillManifest,
  SkillNavigationGroups,
} from "../interfaces/types";
import { validateSkillManifest } from "../schemas/skillSchemas";

export const DEFAULT_EXPERIMENT_MANIFEST: SkillManifest = {
  id: "experiment",
  name: "Experiment",
  zhName: "实验总控与多智能体工作台",
  description:
    "多智能体化学实验研究总控平台，统一编排文献调研、首轮实验设计（Design）、光谱/HPLC 定量（Spectrum）、贝叶斯优化（Optimization）与分离纯化（Separate）。",
  category: "explore",
  route: "/experiment",
  workspace: "experiment",
  defaultSubpage: "overview",
  icon: "flask",
  version: "1.0.0",
  status: "ready",
  commands: ["/experiment"],
  hiddenAliases: [
    {
      alias: "/research",
      targetSubpage: "overview",
      note: "Legacy /research redirected to /experiment.",
    },
    {
      alias: "research",
      targetSubpage: "overview",
      note: "Legacy research id redirected to experiment.",
    },
    {
      alias: "research-runs",
      targetSubpage: "overview",
      note: "Legacy research-runs workspace redirected to experiment.",
    },
    {
      alias: "/research-runs",
      targetSubpage: "overview",
      note: "Legacy /research-runs route redirected to /experiment.",
    },
    {
      alias: "/reaction",
      targetSubpage: "overview",
      note: "Legacy /reaction redirected to /experiment.",
    },
    {
      alias: "reaction",
      targetSubpage: "overview",
      note: "Legacy reaction workspace redirected to experiment.",
    },
  ],
  children: [
    {
      id: "overview",
      label: "Overview",
      zhLabel: "研究总览",
      route: "/experiment/overview",
      icon: "home",
      description: "实验项目总控面板、关联数据统计与研究谱系总览",
    },
    {
      id: "workflow",
      label: "Research Workflow",
      zhLabel: "多智能体流程",
      route: "/experiment/workflow",
      icon: "spark",
      description: "智能任务拆解、人工审核节点、暂停/恢复与失败重试",
    },
    {
      id: "agents",
      label: "Agent Management",
      zhLabel: "智能体管理",
      route: "/experiment/agents",
      icon: "network",
      description: "查看专职智能体状态、调用权限与依赖健康度",
    },
    {
      id: "design",
      label: "Design",
      zhLabel: "首轮实验设计",
      route: "/experiment/design",
      icon: "flask",
      subskillId: "design",
      description: "首轮实验因子设计与试剂配液 SOP 生成 (/design)",
    },
    {
      id: "separate",
      label: "Separate",
      zhLabel: "分离与纯化",
      route: "/experiment/separate",
      icon: "molecule",
      subskillId: "separate",
      description: "TLC Rf 视觉识别、洗脱剂推荐与柱层析梯度规划 (/separate)",
    },
    {
      id: "optimization",
      label: "Optimization",
      zhLabel: "贝叶斯优化",
      route: "/experiment/optimization",
      icon: "chart",
      subskillId: "optimization",
      description: "多目标主动学习与 EDBO+ / Atlas 贝叶斯优化 (/optimization)",
    },
    {
      id: "history",
      label: "Research History",
      zhLabel: "研究历史",
      route: "/experiment/history",
      icon: "note",
      description: "多智能体执行审计时间线、数据溯源与历史迁移",
    },
  ],
  capabilities: [
    "multi-agent-orchestration",
    "selective-task-decomposition",
    "human-in-the-loop-approval",
    "structured-json-handoff",
    "experiment-lineage-tracking",
  ],
  callableBy: ["user", "experiment"],
  dependencies: ["literature", "design", "spectrum", "optimization", "separate"],
  quickPrompts: [
    "/experiment 帮我研究 HMF 到 DFF 的选择性氧化并规划首轮实验",
    "/experiment 基于已导入的 HPLC 定量结果执行下一轮多目标贝叶斯优化",
    "查看当前实验项目的全流程数据谱系与待人工审核节点",
    "为当前粗产物设计 TLC 洗脱体系与硅胶柱层析纯化梯度",
  ],
};

export const DEFAULT_SPECTRUM_MANIFEST: SkillManifest = {
  id: "spectrum",
  name: "Spectrum",
  zhName: "统一光谱与色谱分析",
  description:
    "融合多厂商仪器文件解析（OpenReadout）、色谱反卷积与峰纯度评估（MOCCA2）、HPLC 批量定量及 UV/IR/Raman/NMR 谱图分析。",
  category: "data",
  route: "/spectrum",
  workspace: "spectroscopy",
  defaultSubpage: "overview",
  icon: "spectrum",
  version: "1.0.0",
  status: "ready",
  commands: ["/spectrum"],
  hiddenAliases: [
    {
      alias: "/hplc",
      targetSubpage: "hplc-analysis",
      note: "Hidden redirect of legacy /hplc command to Spectrum -> HPLC Analysis.",
    },
    {
      alias: "hplc",
      targetSubpage: "hplc-analysis",
      note: "Hidden redirect of legacy hplc workspace/id to Spectrum -> HPLC Analysis.",
    },
  ],
  children: [
    {
      id: "overview",
      label: "Overview",
      zhLabel: "谱图总览",
      route: "/spectrum/overview",
      icon: "home",
      description: "统一谱图分析流水线总览与下游 Optimization 数据推送",
    },
    {
      id: "hplc-analysis",
      label: "HPLC Analysis",
      zhLabel: "HPLC 色谱定量",
      route: "/spectrum/hplc",
      icon: "chart",
      description: "完整 HPLC 压缩包/PDF/Excel 批量解析、标准曲线定量与产率曲线",
    },
    {
      id: "data-import",
      label: "Data Import",
      zhLabel: "多厂商导入",
      route: "/spectrum/data-import",
      icon: "import",
      description: "OpenReadout 多品牌色谱/光谱文件自动识别与标准格式转换",
    },
    {
      id: "chromatogram",
      label: "Chromatogram",
      zhLabel: "色谱图与基线",
      route: "/spectrum/chromatogram",
      icon: "spectrum",
      description: "AsLS / SNIP 基线校正、平滑滤波与 DAD 二维峰纯度检验",
    },
    {
      id: "peak-integration",
      label: "Peak Integration",
      zhLabel: "峰积分与解卷积",
      route: "/spectrum/peak-integration",
      icon: "spark",
      description: "手动积分边界微调与重叠峰 Gaussian/EMG 解卷积拟合",
    },
    {
      id: "calibration",
      label: "Calibration",
      zhLabel: "内外标校准",
      route: "/spectrum/calibration",
      icon: "chart",
      description: "外标法/内标法标准曲线拟合、R²、LOD 与 LOQ 计算",
    },
    {
      id: "batch-analysis",
      label: "Batch Analysis",
      zhLabel: "批量定量质控",
      route: "/spectrum/batch-analysis",
      icon: "document",
      description: "多样品重复组 RSD%、离群值检测与项目统一存储同步",
    },
    {
      id: "reports",
      label: "Reports",
      zhLabel: "分析报告",
      route: "/spectrum/reports",
      icon: "note",
      description: "结构化谱图分析报告预览与 Markdown/CSV/JSON/Excel 导出",
    },
  ],
  capabilities: [
    "hplc-batch-quantification",
    "openreadout-multivendor-import",
    "mocca2-baseline-deconvolution",
    "dad-peak-purity",
    "internal-external-calibration",
    "uv-ir-raman-nmr-analysis",
  ],
  callableBy: ["user", "experiment", "optimization"],
  quickPrompts: [
    "/spectrum 汇总当前 HPLC 批次的标准曲线参数、定量产率与质控提示",
    "自动识别并导入 Agilent / Waters / Shimadzu 色谱数据执行基线校正",
    "对共洗脱重叠色谱峰执行 Gaussian/EMG 解卷积并评估 DAD 峰纯度",
    "将批量定量产率与选择性同步至当前项目供 Optimization 直接调用",
  ],
};

export const DEFAULT_DESIGN_MANIFEST: SkillManifest = {
  id: "design",
  name: "Design",
  zhName: "首轮实验设计 (DoE)",
  description:
    "首轮实验设计（全因子、部分因子、Plackett-Burman、拉丁超立方、Sobol 序列）、化学计量配液计算与标准操作规程（SOP）生成。",
  category: "experiment-subskill",
  route: "/design",
  workspace: "experiment",
  defaultSubpage: "design",
  icon: "flask",
  version: "1.0.0",
  status: "ready",
  commands: ["/design"],
  children: [],
  capabilities: [
    "full-fractional-factorial-doe",
    "plackett-burman-screening",
    "latin-hypercube-sobol-qmc",
    "reagent-stoichiometry-dispensing",
    "sop-markdown-generation",
  ],
  callableBy: ["user", "experiment", "optimization"],
};

export const DEFAULT_SEPARATE_MANIFEST: SkillManifest = {
  id: "separate",
  name: "Separate",
  zhName: "TLC 与柱层析分离纯化",
  description:
    "基于化合物极性描述符与 TLC 薄层色谱图像 Rf 自动识别，推荐洗脱剂配比并生成快速硅胶柱层析装柱、梯度洗脱与馏分收集方案。",
  category: "experiment-subskill",
  route: "/separate",
  workspace: "experiment",
  defaultSubpage: "separate",
  icon: "molecule",
  version: "1.0.0",
  status: "ready",
  commands: ["/separate"],
  children: [],
  capabilities: [
    "smiles-polarity-descriptors",
    "tlc-plate-rf-vision-analysis",
    "snyder-eluent-recommendation",
    "flash-column-gradient-planner",
    "separation-outcome-feedback",
  ],
  callableBy: ["user", "experiment", "optimization"],
};

export const DEFAULT_OPTIMIZATION_MANIFEST: SkillManifest = {
  id: "optimization",
  name: "Optimization",
  zhName: "多目标贝叶斯优化",
  description:
    "融合高斯过程代理模型（Matérn 5/2、EI、Thompson Sampling、q-EHVI 帕累托超体积）与隔离式 EDBO+ / Atlas 引擎的实验条件主动学习闭环。",
  category: "experiment-subskill",
  route: "/optimization",
  workspace: "experiment",
  defaultSubpage: "optimization",
  icon: "chart",
  version: "1.0.0",
  status: "ready",
  commands: ["/optimization"],
  children: [],
  capabilities: [
    "gaussian-process-surrogate",
    "multi-objective-qehvi-pareto",
    "thompson-sampling-batch",
    "unknown-feasibility-constraints",
    "isolated-edboplus-atlas-adapters",
  ],
  callableBy: ["user", "experiment", "optimization"],
  dependencies: ["design", "spectrum"],
};

export const CANONICAL_DEFAULT_MANIFESTS: readonly SkillManifest[] = [
  // Explore (exact 4 in canonical display order)
  DEFAULT_EXPERIMENT_MANIFEST,
  literatureManifest,
  drawManifest,
  modelManifest,
  // Data includes the calculator; HPLC remains a Spectrum subpage.
  previewManifest,
  dataManifest,
  DEFAULT_SPECTRUM_MANIFEST,
  structureManifest,
  wavefunctionManifest,
  calculatorManifest,
  // Experiment Subskills (3)
  DEFAULT_DESIGN_MANIFEST,
  DEFAULT_SEPARATE_MANIFEST,
  DEFAULT_OPTIMIZATION_MANIFEST,
] as const;

export interface SkillRegistryOptions {
  /** Pre-load the canonical Illuminate Unified Skills manifests (default: true). */
  preloadDefaults?: boolean;
}

export class SkillRegistry {
  private readonly entries = new Map<string, RegisteredSkillEntry>();
  private readonly listeners = new Set<() => void>();
  private nextOrder = 0;
  private cachedNavigationGroups: SkillNavigationGroups | null = null;

  constructor(options: SkillRegistryOptions = {}) {
    if (options.preloadDefaults !== false) {
      this.registerMany(CANONICAL_DEFAULT_MANIFESTS);
    }
  }

  register<
    TPayload extends Record<string, unknown> = Record<string, unknown>,
    TResult = unknown,
  >(
    manifest: SkillManifest,
    executor?: SkillExecutorFn<TPayload, TResult>,
  ): SkillManifest {
    const validated = validateSkillManifest(manifest);
    const existing = this.entries.get(validated.id);
    const normalizedExecutor = executor as
      | SkillExecutorFn<Record<string, unknown>, unknown>
      | undefined;

    const entry: RegisteredSkillEntry = {
      manifest: validated,
      registeredAt: existing?.registeredAt ?? new Date().toISOString(),
      order: existing ? existing.order : this.nextOrder++,
      executor: normalizedExecutor ?? existing?.executor,
    };

    this.entries.set(validated.id, entry);
    this.invalidateCacheAndNotify();
    return validated;
  }

  registerMany(manifests: readonly SkillManifest[]): SkillManifest[] {
    return manifests.map((manifest) => this.register(manifest));
  }

  unregister(skillId: string): boolean {
    const deleted = this.entries.delete(skillId.trim());
    if (deleted) {
      this.invalidateCacheAndNotify();
    }
    return deleted;
  }

  has(skillId: string): boolean {
    return this.entries.has(skillId.trim());
  }

  get(skillId: string): SkillManifest | undefined {
    return this.entries.get(skillId.trim())?.manifest;
  }

  getEntry(skillId: string): RegisteredSkillEntry | undefined {
    return this.entries.get(skillId.trim());
  }

  getAll(): SkillManifest[] {
    return this.getSortedEntries().map((entry) => entry.manifest);
  }

  listByCategory(category: SkillCategory): SkillManifest[] {
    return this.getSortedEntries()
      .filter((entry) => entry.manifest.category === category)
      .map((entry) => entry.manifest);
  }

  /**
   * Auto-generates the Level-1 (`explore` / `data`), Level-2 (`SkillManifest`),
   * and Level-3 (`manifest.children`) Sidebar navigation hierarchy directly from
   * registered manifests. Cached by reference for `useSyncExternalStore`.
   */
  getNavigationGroups = (): SkillNavigationGroups => {
    if (this.cachedNavigationGroups) {
      return this.cachedNavigationGroups;
    }
    this.cachedNavigationGroups = {
      explore: this.listByCategory("explore"),
      data: this.listByCategory("data"),
    };
    return this.cachedNavigationGroups;
  };

  setExecutor<
    TPayload extends Record<string, unknown> = Record<string, unknown>,
    TResult = unknown,
  >(skillId: string, executor: SkillExecutorFn<TPayload, TResult>): void {
    const entry = this.entries.get(skillId.trim());
    if (!entry) {
      throw new Error(
        `Cannot attach executor: skill "${skillId}" is not registered in SkillRegistry.`,
      );
    }
    entry.executor = executor as SkillExecutorFn<
      Record<string, unknown>,
      unknown
    >;
  }

  getExecutor(
    skillId: string,
  ): SkillExecutorFn<Record<string, unknown>, unknown> | undefined {
    return this.entries.get(skillId.trim())?.executor;
  }

  /**
   * Checks whether `callerId` (e.g. "user", "experiment", "optimization")
   * is permitted to invoke `targetSkillId` according to `manifest.callableBy`.
   */
  canInvoke(callerId: string, targetSkillId: string): boolean {
    const normalizedCaller = callerId.trim();
    if (!normalizedCaller) return false;
    const target = this.get(targetSkillId);
    if (!target) return false;
    return (
      target.callableBy.includes("*") ||
      target.callableBy.includes(normalizedCaller)
    );
  }

  /**
   * Validates that all `manifest.dependencies` across registered skills exist
   * and do not self-reference.
   */
  validateDependencies(): SkillDependencyValidationResult {
    const issues: SkillDependencyValidationIssue[] = [];
    const entries = this.getSortedEntries();

    for (const { manifest } of entries) {
      for (const depId of manifest.dependencies ?? []) {
        if (depId === manifest.id) {
          issues.push({
            skillId: manifest.id,
            missingDependencyId: depId,
            reason: "self-dependency",
            message: `Skill "${manifest.id}" declares a circular self-dependency on "${depId}".`,
          });
          continue;
        }
        if (!this.entries.has(depId)) {
          issues.push({
            skillId: manifest.id,
            missingDependencyId: depId,
            reason: "missing",
            message: `Skill "${manifest.id}" depends on unregistered skill "${depId}".`,
          });
        }
      }
    }

    return {
      valid: issues.length === 0,
      checkedSkillCount: entries.length,
      issues,
    };
  }

  /**
   * Resolves a slash command (with or without trailing natural-language topic,
   * e.g. "/experiment 设计 HMF 氧化", "/hplc 汇总批次", "/molecule", "/design")
   * including hidden backward-compatible redirects.
   */
  resolveCommand(rawCommandOrInput: string): ResolvedSkillRoute | undefined {
    const trimmed = rawCommandOrInput.trim();
    if (!trimmed) return undefined;

    const firstToken = trimmed.split(/\s+/)[0] ?? "";
    const lowerToken = firstToken.toLowerCase();
    const withSlash = lowerToken.startsWith("/")
      ? lowerToken
      : `/${lowerToken}`;
    const withoutSlash = lowerToken.replace(/^\/+/, "");

    const manifests = this.getAll();

    // 1. Primary commands
    for (const skill of manifests) {
      if (skill.commands.some((cmd) => cmd.toLowerCase() === withSlash)) {
        return {
          skill,
          skillId: skill.id,
          workspace: skill.workspace,
          canonicalRoute: this.computeCanonicalRoute(skill, skill.defaultSubpage),
          subpageId: skill.defaultSubpage,
          matchedBy: "command",
          isLegacyRedirect: false,
        };
      }
    }

    // 2. Hidden aliases (e.g. /hplc -> spectrum:hplc-analysis, /research & /reaction -> experiment, /molecule -> structure)
    for (const skill of manifests) {
      for (const hidden of skill.hiddenAliases ?? []) {
        const aliasLower = hidden.alias.toLowerCase();
        const aliasSlash = aliasLower.startsWith("/")
          ? aliasLower
          : `/${aliasLower}`;
        const aliasPlain = aliasLower.replace(/^\/+/, "");
        if (withSlash === aliasSlash || withoutSlash === aliasPlain) {
          const targetSubpage = hidden.targetSubpage ?? skill.defaultSubpage;
          return {
            skill,
            skillId: skill.id,
            workspace: skill.workspace,
            canonicalRoute: this.computeCanonicalRoute(skill, targetSubpage),
            subpageId: targetSubpage,
            matchedBy: "hidden-alias",
            matchedAlias: hidden.alias,
            isLegacyRedirect: true,
          };
        }
      }
    }

    // 3. Direct skill ID fallback (e.g. "spectrum" or "/spectrum")
    const byId = this.get(withoutSlash);
    if (byId) {
      return {
        skill: byId,
        skillId: byId.id,
        workspace: byId.workspace,
        canonicalRoute: this.computeCanonicalRoute(byId, byId.defaultSubpage),
        subpageId: byId.defaultSubpage,
        matchedBy: "id",
        isLegacyRedirect: false,
      };
    }

    return undefined;
  }

  /**
   * Resolves a route path, subpage path, workspace ID, or legacy path
   * (e.g. "/spectrum", "/spectrum/hplc", "/spectrum/hplc-analysis", "/hplc",
   * "/research", "/reaction", "/molecule", "favorites", "concepts").
   */
  resolveRoute(rawRouteOrPath: string): ResolvedSkillRoute | undefined {
    const cleaned = rawRouteOrPath
      .trim()
      .split(/[?#]/)[0]
      ?.trim()
      .replace(/\/+$/, "");
    if (!cleaned) return undefined;

    const lower = cleaned.toLowerCase();
    const withSlash = lower.startsWith("/") ? lower : `/${lower}`;
    const withoutSlash = lower.replace(/^\/+/, "");
    const manifests = this.getAll();

    // 1. Exact L3 child route or `/<skillId>/<childId>` match
    for (const skill of manifests) {
      for (const child of skill.children) {
        const childRouteLower = child.route.toLowerCase().replace(/\/+$/, "");
        const syntheticRoute = `${skill.route.toLowerCase()}/${child.id.toLowerCase()}`;
        if (withSlash === childRouteLower || withSlash === syntheticRoute) {
          return {
            skill,
            skillId: skill.id,
            workspace: skill.workspace,
            canonicalRoute: child.route,
            subpageId: child.id,
            matchedBy: "subpage",
            isLegacyRedirect: false,
          };
        }
      }
    }

    // 2. Exact canonical skill route match (e.g. "/experiment", "/spectrum", "/design")
    for (const skill of manifests) {
      if (skill.route.toLowerCase() === withSlash) {
        return {
          skill,
          skillId: skill.id,
          workspace: skill.workspace,
          canonicalRoute: this.computeCanonicalRoute(skill, skill.defaultSubpage),
          subpageId: skill.defaultSubpage,
          matchedBy: "route",
          isLegacyRedirect: false,
        };
      }
    }

    // 3. Hidden alias route redirects (e.g. "/hplc" -> "/spectrum/hplc" subpage "hplc-analysis")
    for (const skill of manifests) {
      for (const hidden of skill.hiddenAliases ?? []) {
        const aliasLower = hidden.alias.toLowerCase().replace(/\/+$/, "");
        const aliasWithSlash = aliasLower.startsWith("/")
          ? aliasLower
          : `/${aliasLower}`;
        const aliasWithoutSlash = aliasLower.replace(/^\/+/, "");
        if (withSlash === aliasWithSlash || withoutSlash === aliasWithoutSlash) {
          const targetSubpage = hidden.targetSubpage ?? skill.defaultSubpage;
          return {
            skill,
            skillId: skill.id,
            workspace: skill.workspace,
            canonicalRoute: this.computeCanonicalRoute(skill, targetSubpage),
            subpageId: targetSubpage,
            matchedBy: "hidden-alias",
            matchedAlias: hidden.alias,
            isLegacyRedirect: true,
          };
        }
      }
    }

    // 4. Special Preview multi-workspace mappings ("favorites", "concepts")
    const previewSkill = this.get("preview");
    if (previewSkill) {
      if (withoutSlash === "favorites") {
        return {
          skill: previewSkill,
          skillId: "preview",
          workspace: "favorites",
          canonicalRoute: "/preview/favorites",
          subpageId: "favorites",
          matchedBy: "workspace",
          isLegacyRedirect: false,
        };
      }
      if (withoutSlash === "concepts" || withoutSlash === "knowledge-network") {
        return {
          skill: previewSkill,
          skillId: "preview",
          workspace: "concepts",
          canonicalRoute: "/preview/knowledge-network",
          subpageId: "knowledge-network",
          matchedBy: "workspace",
          isLegacyRedirect: false,
        };
      }
    }

    // 5. Primary workspace match (prefer top-level explore/data skills over subskills sharing "experiment")
    const primarySkills = manifests.filter(
      (item) => item.category === "explore" || item.category === "data",
    );
    for (const skill of [...primarySkills, ...manifests]) {
      if (skill.workspace.toLowerCase() === withoutSlash) {
        return {
          skill,
          skillId: skill.id,
          workspace: skill.workspace,
          canonicalRoute: this.computeCanonicalRoute(skill, skill.defaultSubpage),
          subpageId: skill.defaultSubpage,
          matchedBy: "workspace",
          isLegacyRedirect: false,
        };
      }
    }

    return this.resolveCommand(cleaned);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private computeCanonicalRoute(
    skill: SkillManifest,
    subpageId?: string,
  ): string {
    if (!subpageId) return skill.route;
    if (skill.id === "spectrum" && subpageId === "hplc-analysis") {
      return "/spectrum/hplc";
    }
    const child = skill.children.find((item) => item.id === subpageId);
    if (child && subpageId !== skill.defaultSubpage) {
      return child.route;
    }
    return skill.route;
  }

  private getSortedEntries(): RegisteredSkillEntry[] {
    return Array.from(this.entries.values()).sort((a, b) => a.order - b.order);
  }

  private invalidateCacheAndNotify(): void {
    this.cachedNavigationGroups = null;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const skillRegistry = new SkillRegistry();
