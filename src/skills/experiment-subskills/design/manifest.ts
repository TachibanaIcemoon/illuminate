import type { SkillManifest } from "../../../shared/unified-skills/types";

export const designManifest: SkillManifest = {
  id: "design",
  name: "Design",
  zhName: "首轮实验设计",
  description:
    "Initial Design of Experiments (Full Factorial, Box-Hunter Fractional Factorial, Plackett-Burman, Maximin Latin Hypercube, Joe-Kuo Sobol QMC) with stoichiometry dispensing and SOP generation.",
  category: "experiment-subskill",
  route: "/design",
  workspace: "experiment",
  defaultSubpage: "design",
  icon: "flask",
  version: "2.0.0",
  status: "ready",
  commands: ["/design"],
  children: [],
  capabilities: [
    "full-fractional-factorial-doe",
    "plackett-burman-screening",
    "latin-hypercube-sobol-qmc",
    "nl-doe-objective-parser",
    "reagent-stoichiometry-dispensing",
    "sop-markdown-generation",
  ],
  callableBy: ["user", "experiment", "optimization"],
  dependencies: [],
  quickPrompts: [
    "帮我设计 HMF 到 DFF 选择性氧化的首轮实验，考察温度 60-110°C、时间 2-10h、催化剂 CuBr2/Fe(NO3)3、溶剂 MeCN/DMSO",
    "设计二苯甲酮光还原首轮实验，考察波长 365/395/420 nm、光照时间 15-120 min、底物浓度 0.02-0.10 M",
    "设计 Buchwald-Hartwig 偶联部分因子筛选实验，考察温度、时间、Pd用量、配体与碱",
  ],
  inputSchema: {
    type: "object",
    title: "DesignPlanRequest",
    description: "Structured Round-1 Design of Experiments generation request.",
    properties: {
      projectId: { type: "string", description: "Target project ID." },
      experimentId: { type: "string", description: "Optional parent experiment ID." },
      title: { type: "string", description: "Experiment design title." },
      objectiveText: { type: "string", description: "Natural-language first-round experimental objective." },
      method: {
        type: "string",
        description: "DoE sampling algorithm.",
        enum: ["full_factorial", "fractional_factorial", "plackett_burman", "latin_hypercube", "sobol"],
      },
    },
  },
  outputSchema: {
    type: "object",
    title: "DesignPlanPayload",
    description: "Generated DoE matrix, dispensing table, resolution diagnostics, and Markdown SOP.",
    required: ["designId", "projectId", "experimentId", "method", "factors", "rows", "sopMarkdown"],
  },
};
