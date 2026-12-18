import type {
  IlluminateAPI,
  ProjectFilesAPI,
  ResearchPaperSearchResult,
} from "../../shared/ipc";
import type {
  CompoundSpectralFingerprint,
  LiteratureDrawHandoffPayload,
  LiteratureSotaPoint,
  LiteratureWatchKind,
  MeasuredExperimentPoint,
  MeasuredPeakComparisonInput,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "../../shared/literature/advancedLookupContracts";
import type { CrossPaperEvidenceInput } from "../../shared/literature/crossPaperConflictDetector";
import type { ComplianceCitedPaperInput } from "../../shared/literature/siSubmissionCompliance";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { CdlScanRatePoint } from "../../shared/scientific-engines/electrocatalysisMetrics";
import type { Paper, PaperFolder } from "../../shared/models";
import { knownKeys } from "../ai/toolContracts";
import type { WorkspaceID } from "../components/libraryState";
import type { PublicLiteratureCapableAPI } from "../lookup/paperLookupEngine";
import type { WorkspaceProject } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { argumentString, boundedJSON } from "./context";
import { LITERATURE_AGENT_TOOL_DEFINITIONS } from "./literatureAgentTools";
import type {
  ConversationContext,
  ResearchAgentMode,
  ResearchToolCall,
} from "./types";

export const PROJECT_FOLDER_TOOL_NAMES = [
  "get_project_local_folder",
  "bind_project_local_folder",
  "list_literature_folders",
  "create_literature_folder",
  "assign_folder_to_project",
] as const;

export const UNIFIED_EXPERIMENT_TOOL_NAMES = [
  "experiment_plan_workflow",
  "experiment_run_workflow",
  "design_generate_plan",
  "separate_plan_purification",
  "optimization_recommend_next",
] as const;

export type UnifiedExperimentToolName = (typeof UNIFIED_EXPERIMENT_TOOL_NAMES)[number];

export function isUnifiedExperimentToolName(tool: string): tool is UnifiedExperimentToolName {
  return (UNIFIED_EXPERIMENT_TOOL_NAMES as readonly string[]).includes(tool);
}

export type ProjectFolderToolName = (typeof PROJECT_FOLDER_TOOL_NAMES)[number];

export function isProjectFolderToolName(tool: string): tool is ProjectFolderToolName {
  return (PROJECT_FOLDER_TOOL_NAMES as readonly string[]).includes(tool);
}

export const LOOKUP_ADVANCED_TOOL_NAMES = [
  "lookup_extract_table_and_smiles",
  "lookup_extract_si_fingerprints",
  "lookup_watch_digest",
  "lookup_diagnose_sota_benchmark",
] as const;

export type LookupAdvancedToolName = (typeof LOOKUP_ADVANCED_TOOL_NAMES)[number];

export function isLookupAdvancedToolName(tool: string): tool is LookupAdvancedToolName {
  return (LOOKUP_ADVANCED_TOOL_NAMES as readonly string[]).includes(tool);
}

export const SCIENTIFIC_OPEN_TOOL_NAMES = [
  "compute_kinetics_and_gibbs",
  "simulate_hrms_and_deconvolve",
  "compute_stoichiometry_and_green_metrics",
  "evaluate_electro_and_photocatalysis",
  "audit_literature_conflicts_and_si",
  "export_fair_rocrate_provenance",
  "run_scientific_suite_engine",
  "synthesize_literature_corpus",
] as const;

export type ScientificOpenToolName = (typeof SCIENTIFIC_OPEN_TOOL_NAMES)[number];

export function isScientificOpenToolName(tool: string): tool is ScientificOpenToolName {
  return (SCIENTIFIC_OPEN_TOOL_NAMES as readonly string[]).includes(tool);
}

export const OPEN_SKILL_TOOL_DEFINITIONS: Readonly<Record<string, string>> = {
  get_project_local_folder:
    '{"directory":""} 查询项目工作文件夹的关联状态，并列出其中的顶层或指定子目录文件。',
  bind_project_local_folder:
    "{} 在工作区内修改模式下打开系统文件夹选择器，为当前项目关联或更换本地磁盘文件夹。",
  list_literature_folders:
    "{} 列出所有文献文件夹、各文件夹内论文数量与标题，以及每个文件夹已关联的项目。",
  create_literature_folder:
    '{"name":"文件夹名称","projectId":"可选关联项目id"} 在工作区内修改模式下新建文献文件夹，并可自动关联到项目。',
  assign_folder_to_project:
    '{"folderId":"文献文件夹id或名称","projectId":"可选目标项目id，省略为当前项目","linked":true} 关联或解除文献文件夹与项目的绑定关系。',
  public_paper_lookup:
    '{"query":"课题、科学问题、关键词或 DOI","expandedQueries":["可选补充英文/机理检索词"],"openAccessOnly":false,"limit":12,"citationStyle":"gbt7714|acs|apa|bibtex|ris|csljson"} 优先并发调用 OpenAlex、Crossref、Europe PMC、PubMed (NCBI)、arXiv、Semantic Scholar、DBLP 七大免密钥公开学术接口检索去重论文、撤稿/勘误预警、OpenAlex 公开期刊指标、开放全文段落与标准引文。',
  lookup_paper_passages:
    '{"query":"检索词或双引号精确短语","folderId":"可选文献文件夹id或名称","paperId":"可选指定论文id","limit":12,"citationStyle":"gbt7714|acs|apa|bibtex|ris|csljson"} 跨本地论文 PDF 全文页码、导读摘要、核心概念与笔记检索原文片段，返回带 [p.X] 页码出处的原文证据与标准格式引文。',
  lookup_extract_table_and_smiles:
    '{"text":"可选直接传入论文/SI表格或实验段落文本","paperId":"可选指定本地论文id","handoffToDraw":false} 从论文/SI 文本或本地 PDF 缓存页中重建实验筛选表格（表头、行、CSV、反应条目）并识别化学物质标准名、SMILES、分子式与角色（绝不编造未知 SMILES），可选一键推送至 /draw 化学绘图。',
  lookup_extract_si_fingerprints:
    '{"text":"可选直接传入SI核磁/质谱/HPLC表征文本","paperId":"可选指定本地论文id","measuredPeaks":[{"position":7.82,"unit":"ppm"}],"handoffToSpectrum":false} 提取文献或 SI 中的 1H NMR、13C NMR、HRMS、IR、HPLC tR 真实谱学指纹，支持与实测峰位列表（measuredPeaks）执行容差匹配，并可一键推送至 /spectrum 实测核验。',
  lookup_watch_digest:
    '{"action":"run|subscribe|list","kind":"topic|author|journal","query":"课题关键词、作者ORCID或期刊ISSN","label":"可选订阅显示名"} 查看当前项目的课题关键词、作者 ORCID 或期刊 ISSN 文献追踪订阅与最新巡检简报（list），新增/更新订阅（subscribe），或立即调用公开学术接口生成增量新文献巡检简报（run）。',
  lookup_diagnose_sota_benchmark:
    '{"text":"可选文献反应条件段落","measuredYieldPercent":88,"measuredTemperatureC":80,"measuredTimeHours":4,"measuredSolvent":"water","measuredCatalyst":"Fe-N-C","handoffToOptimization":false} 提取文献反应条件与 SOTA 产率基准，结合项目统一存储实测记录或显式实测参数执行多维对标诊断并生成论文 Discussion 对标段落，可选一键推送至 /optimization 条件优化。',
  ...LITERATURE_AGENT_TOOL_DEFINITIONS,
  terminal_list_sessions:
    "{} 列出当前已打开的 PowerShell / CMD / SSH 终端会话标签及当前焦点会话。",
  terminal_open_session:
    '{"shell":"powershell|cmd","cwd":"可选工作目录，省略时默认使用当前项目关联的本地文件夹"} 打开新的本地终端标签页。',
  terminal_run_command:
    '{"command":"要执行的命令行","sessionId":"可选会话id，省略时默认在当前焦点终端实时执行","shell":"powershell|cmd","cwd":"可选工作目录","timeoutMs":20000} 在终端实时执行命令并返回 {sessionID, shell, command, exitCode, timedOut, output}。',
  terminal_read_output:
    '{"sessionId":"可选会话id，省略时读取当前焦点终端","maxChars":12000} 读取终端最近屏幕输出。',
  create_photoreaction_bo_project:
    '{"name":"可选项目名称"} 在工作区内修改模式下新建二苯甲酮光还原多目标贝叶斯优化（BO）反应项目，返回化学空间、初始批次与首轮 Matérn 5/2 GP-EI 推荐摘要。',
  backfill_hplc_to_reaction:
    '{"reactionProjectId":"可选反应项目id","reactionBatchId":"可选反应批次id","hplcBatchId":"可选HPLC批次id"} 在工作区内修改模式下将已解析的 HPLC 批次外标定量产率、转化率与选择性一键回填到目标反应项目批次，并返回质控提示。',
  experiment_plan_workflow:
    '{"goal":"研究目标描述","experimentId":"可选实验课题id"} 按需智能拆解实验研究目标，仅挑选当前项目状态所需的专职智能体（Literature / Design / Spectrum / Optimization / Separate），返回结构化步骤计划。',
  experiment_run_workflow:
    '{"goal":"研究目标描述","experimentId":"可选实验课题id"} 在工作区内修改模式下创建并启动多智能体实验研究工作流，持久化到项目统一科学存储（遇到投料或 BO 确认节点自动停在 waiting_approval）。',
  design_generate_plan:
    '{"objectiveText":"首轮实验目标描述","method":"latin_hypercube|sobol|full_factorial|fractional_factorial|plackett_burman","sampleCount":8,"experimentId":"可选实验id"} 生成首轮实验设计（DoE）矩阵、化学计量移液表与 SOP 并保存到项目统一存储。',
  separate_plan_purification:
    '{"title":"纯化方案标题","crudeMassMg":150,"experimentId":"可选实验id"} 生成化合物极性分析、TLC 洗脱体系推荐（含适用域与 ±Rf 不确定度）及快速硅胶柱层析梯度收集方案并保存到项目统一存储。',
  optimization_recommend_next:
    '{"title":"优化轮次标题","engine":"builtin-gp|edboplus|atlas","acquisition":"qehvi|ei|ts|ucb|active_learning","batchSize":3,"experimentId":"可选实验id"} 读取当前项目统一存储中的 Design 矩阵与 Spectrum 定量产率/选择性，运行高斯过程贝叶斯优化并生成下一轮候选实验。',
  compute_kinetics_and_gibbs:
    '{"points":[{"temperatureK":300,"rateConstant":0.012,"sigmaK":0.0005}],"kH":0.084,"kD":0.019,"pathways":[{"id":"p1","name":"主路径","states":[{"label":"R","kind":"reactant","deltaGKJPerMol":0},{"label":"TS1","kind":"ts","deltaGKJPerMol":62.4},{"label":"P","kind":"product","deltaGKJPerMol":-45.0}]}],"refTemperatureK":298.15} 拟合 Arrhenius 活化能 Ea、Eyring 过渡态热力学（ΔH‡/ΔS‡/ΔG‡ 与 95% 置信区间）、H/D 动力学同位素效应（KIE 与 ΔΔG‡ 机理判据）及多路径吉布斯自由能决速跨度（Kozuch-Shaik Energetic Span TDI/TDTS 与理论 TOF）。',
  simulate_hrms_and_deconvolve:
    '{"formula":"C6H4O3","adduct":"[M+H]+","measuredPeaks":[{"mz":125.0234,"intensity":100}],"tolerancePpm":5,"x":[1680,1700,1720],"y":[0.12,0.95,0.24],"profile":"pseudo-voigt","calibrationSlope":1000} 基于 IUPAC 精确同位素质量模拟 HRMS 同位素精细包络并执行 ≤5.0 ppm 期刊级实测质量与余弦相似度核验；或对光谱/色谱数值序列（x, y）执行 ALS 非对称最小二乘基线扣除、Gaussian/Lorentzian/Pseudo-Voigt 重叠峰解卷积及 ICH Q2 信噪比（SNR/LOD/LOQ）定量评估。',
  compute_stoichiometry_and_green_metrics:
    '{"limitingSubstrateMmol":1,"scaleMultiplier":1,"reagents":[{"name":"HMF","role":"limiting_substrate","phase":"solid","molecularWeightGPerMol":126.11,"equivalents":1,"purityPercent":99}],"solvent":"water","reactants":[{"name":"HMF","molecularWeightGPerMol":126.11,"massMg":126.11}],"product":{"name":"DFF","molecularWeightGPerMol":124.09,"isolatedMassMg":114.2}} 计算纯度折算实验台精确称量/母液移液投料表（含微量称量、超微量移液与 ≥20 mmol 放大放热预警），并执行 CHEM21 溶剂 EHS 四级安全评估与绿色化学定量指标（原子经济性 AE、反应质量效率 RME、E-Factor、过程质量强度 PMI 及 A+~D 评级）。',
  evaluate_electro_and_photocatalysis:
    '{"polarizationPoints":[{"potentialVvsRHE":1.48,"currentDensityMaPerCm2":10}],"equilibriumPotentialVvsRHE":1.229,"solutionResistanceOhmCm2":5,"electronsTransferred":2,"productMmol":0.05,"totalChargeCoulombs":10.2,"cdlPoints":[{"scanRateMvPerSec":20,"halfDeltaJMaPerCm2":0.8}],"nyquistPoints":[{"frequencyHz":1000,"zRealOhm":12.4,"zImagNegOhm":6.1}],"wavelengthNm":420,"irradianceMwPerCm2":10,"illuminatedAreaCm2":1,"irradiationTimeSec":3600,"electronsPerMolecule":2} 确定性评估电催化极化曲线（iR 补偿、η10/η50/η100 过电位与自动最优线性区间 Tafel 斜率）、法拉第效率 FE、双电层电容 Cdl/ECSA、Randles 等效电路 EIS 阻抗拟合，以及光催化单波长表观量子产率（AQY %、光子通量）与多波长作用光谱-紫外可见吸收相关性判据。',
  audit_literature_conflicts_and_si:
    '{"text":"可选论文实验或SI谱学表征文本","paperId":"可选指定本地论文id","papers":[{"sourceRef":"[#1]","title":"论文标题","doi":"10.1021/xxx","text":"摘要或段落","isRetracted":false}],"manuscriptSnippets":["可选待投稿正文片段用于双盲匿名扫描"],"hrmsMaxPpmTolerance":5} 跨多篇文献或本地 PDF 缓存执行机理立场共识/分歧检测、产率/温度稳健统计离群点（中位数/MAD/修正 Z 分数）与撤稿文献污染阻断审计，并按 ACS/RSC/Wiley/Nature 五维投稿门禁（1H/13C NMR 完整性、HRMS ≤5 ppm、零撤稿引用、手性色谱 % ee、双盲匿名泄露扫描）生成 SI 合规自检评分报告。',
  export_fair_rocrate_provenance:
    '{"topicQuery":"课题检索主题，省略时使用当前项目名","text":"可选补充文献/SI文本","paperId":"可选指定本地论文id"} 汇总当前项目已核验文献引文、重建实验表格、化学结构 SMILES、SI 谱学指纹、反应条件与 SOTA 对标数据，生成符合 W3C RO-Crate 1.1 规范的 JSON-LD 科研溯源数据包、RFC 6234 SHA256SUMS.txt 校验清单与 Merkle 根哈希，并现场执行防篡改完整性自校验。',
  run_scientific_suite_engine:
    '{"action":"list|recommend|describe|compute|pipeline","domain":"可选 literature-intel|kinetics|spectroscopy|electro-energy|cheminfo|chemometrics|materials|bio-manuscript","query":"可选自然语言任务或检索关键词","engineId":"计算模块id，如 casRegistryValidator、marcusPhotoredoxEt、xrdScherrerWilliamsonHall、algebraicRedoxBalancer","functionName":"可选导出函数名，省略则调用默认主函数","args":"传入计算参数（省略时可启用 useDefaultPreset）","useDefaultPreset":false,"pipelineId":"可选跨领域多步管线模板id","exportFormat":"可选 markdown|latex|csv"} 统一检索、双语自然语言智能推荐（recommend）、查看默认算例参数提示（describe）、单模块确定性调用（compute）或运行跨领域多步 DAG 计算管线（pipeline），覆盖八大科研领域全部 128 项零幻觉专业数值引擎并支持一键生成 ELN Markdown、LaTeX booktabs 三线表与 CSV 报告。',
  synthesize_literature_corpus:
    '{"documents":[{"docId":"p1","title":"论文标题","journal":"J. Am. Chem. Soc.","year":2025,"text":"正文或实验段落"}],"rawBibliography":"可选粘贴 .bib 或 .ris 题录文本","journalStyle":"iso4_abbrev|expanded_full|preserve","textEncoding":"unicode|bibtex_latex|preserve","upgradePreprints":true} 跨多篇论文或项目本地 PDF 综合生成文献情报档案（模10核验去重 CAS 化学物质清单、跨文献同缩写异义冲突词表、ISO-4 期刊分布、多国基金资助提取与 12 维实验可重复性评分报告），或对 .bib/.ris 参考文献库执行预印本升级正式版、无损去重、ISO-4 刊名缩写与 LaTeX/mhchem 编码规范化。',
};

export const OPEN_NATURAL_LANGUAGE_TOOL_SPEC = [
  "【全工作区开放自然语言技能目录（无需 / 命令前缀，可直接按用户自然语言意图自由组合调用）】",
  "- 项目与本地文件夹（/project）：list_projects、get_project_local_folder、bind_project_local_folder、list_project_files、search_project_files、read_project_file、analyze_project_file、create_project_directory、write_project_file、edit_project_file、list_project_assets、inspect_asset、create_project、save_note",
  "- 探索 · Experiment 主控、科学计算工作台与专职实验技能（/experiment、/design、/separate、/optimization）：experiment_plan_workflow、experiment_run_workflow、design_generate_plan（首轮 DoE 因子设计与配液 SOP）、separate_plan_purification（TLC 洗脱剂推荐与硅胶柱层析梯度）、optimization_recommend_next（多目标高斯过程与 EDBO+/Atlas 贝叶斯优化）、compute_kinetics_and_gibbs（Arrhenius/Eyring 活化参数拟合、KIE 动力学同位素效应与多路径吉布斯自由能能垒跨度）、compute_stoichiometry_and_green_metrics（实验台纯度折算称量移液表、CHEM21 溶剂安全分级与 AE/PMI/E-Factor 绿色化学评估）、evaluate_electro_and_photocatalysis（电催化极化 Tafel/法拉第效率/ECSA/Nyquist 阻抗拟合与光催化 AQY 表观量子产率及作用光谱）、run_scientific_suite_engine（八大领域 128 项科研与文献确定性计算总控引擎），兼容历史反应工具 list_reaction_projects、read_reaction_project、create_photoreaction_bo_project、backfill_hplc_to_reaction、screen_reaction_conditions、rank_reaction_conditions",
  "- 文献与资料 · 论文查阅（/lookup 公开学术接口自主论文查阅与跨模块实验闭环）：public_paper_lookup（优先并发查询 OpenAlex / Crossref / Europe PMC / PubMed / arXiv / Semantic Scholar / DBLP 七大免密钥公开学术库，融合去重 DOI、撤稿/勘误预警、OpenAlex 公开期刊指标、开放全文段落与 6 种标准引文）、lookup_paper_passages（跨本地论文与 SI PDF 秒级全文检索 [p.X] 原文片段与标准引文）、lookup_extract_table_and_smiles（重建论文/SI 实验表格 CSV 与化学物质 SMILES 识别，可直推 /draw 二维绘图）、lookup_extract_si_fingerprints（提取 SI 1H/13C NMR、HRMS、IR、HPLC tR 谱学指纹并与实测峰核验，可直推 /spectrum）、lookup_watch_digest（课题关键词 / 作者 ORCID / 期刊 ISSN 文献追踪订阅与增量新文献巡检简报）、lookup_diagnose_sota_benchmark（实测产率条件与文献 SOTA 基准多维对标诊断、生成论文 Discussion 对比段落并可直推 /optimization 条件优化）、audit_literature_conflicts_and_si（多文献机理分歧/产率离群点/撤稿污染检测与 ACS/RSC/Wiley/Nature 五维投稿 SI 合规自检）、synthesize_literature_corpus（多文献 CAS 试剂清单/缩略语冲突/基金分布/12 维可重复性综合档案与 BibTeX/RIS 预印本升级及 ISO-4 规范化清洗）、export_fair_rocrate_provenance（W3C RO-Crate 1.1 科研溯源包与 SHA256SUMS.txt 防篡改完整性校验）",
  "- 探索 · Literature（/literature PaperSearch 权威多源学术文献平台）：paper_search_query（多源文献检索与自动 DOI 核验）、paper_verify_doi（批量 DOI 真实性核验）、paper_search_snippets（论文正文 Full Text 片段检索）、paper_journal_metrics（期刊影响因子 IF 与 JCR/中科院/新锐分区查询）、paper_citations（参考文献与施引文献网络）、paper_download（合法授权全文 PDF 与 SI 补充材料下载）、paper_open_in_preview（一键导入并在 Preview 阅读器打开）、search_literature",
  "- 探索 · Draw（/draw 二维化学绘图）：reactio_draw（传入分子 SMILES 或反应 SMILES 新建图稿）、reactio_import（导入 CDX/CDXML）",
  "- 探索 · Model（/model 三维原子建模）：modeling_tool（晶体/分子构建、对称性、位点与几何测量）",
  "- 数据 · Preview（/preview 本地 PDF/SI 阅读批注、论文查阅台 /lookup、文献文件夹与知识网络）：lookup_paper_passages（跨本地论文 PDF 全文检索 [p.X] 原文片段与标准引文）、read_paper、read_docx、ocr_scan、list_literature_folders、create_literature_folder、assign_folder_to_project、read_knowledge、citation_search、citation_expand、citation_compare、read_citation_network",
  "- 数据 · Data（/data 统计回归）：analyze_data（描述统计、OLS 线性拟合、分布直方图）",
  "- 数据 · Spectrum（/spectrum 统一光谱与 HPLC 色谱分析，兼容旧 /hplc）：analyze_spectrum（本地寻峰、区间积分与解卷积）、simulate_hrms_and_deconvolve（IUPAC 高分辨质谱 HRMS 同位素包络模拟与 ≤5 ppm 核验、ALS 基线扣除、Pseudo-Voigt 重叠峰解卷积及 ICH Q2 信噪比 LOD/LOQ）、list_hplc_batches、read_hplc_batch、import_hplc_archive、plot_hplc_curve（自然语言生成内嵌产率/转化率/组间对比曲线卡片）",
  "- 数据 · Structure（/structure 结构与轨迹）：analyze_molecule（结构、轨迹 RMSD/回转半径、CV，或用 view 调整已打开轨迹的追踪、标注、配色、截断和复制）",
  "- 数据 · Wavefunction（/wavefunction 波函数体数据）：analyze_volume（三维网格积分、极值与平面平均）",
  "- 终端 · Terminal（/terminal 实时命令行）：terminal_list_sessions、terminal_open_session、terminal_run_command（直接在 PowerShell/CMD/SSH 终端中实时运行命令并获取退出码与输出）、terminal_read_output",
  "- 工作区跳转：open_workspace（支持 projects、experiment、design、separate、optimization、literature、preview/library、paper-lookup/lookup、favorites、concepts、drawing、modeling、analysis、spectroscopy/spectrum、molecules、wavefunction、terminal，以及兼容历史别名 hplc、reaction、research-runs）",
  "【学术文献零幻觉硬性准则（DeepSeek 必须严格遵守）】：涉及任何学术文献查阅、DOI 查验、论文正文片段、引文关系、期刊影响因子（IF）或 JCR/中科院分区查询时，必须优先调用公开学术接口工具 public_paper_lookup 或经过验证的 PaperSearch 工具（paper_search_query、paper_verify_doi、paper_search_snippets、paper_journal_metrics、paper_citations）；绝对严禁凭模型记忆编造任何虚假论文标题、作者、年份、虚假 DOI、正文引语或猜测期刊影响因子与分区（工具返回未找到或未配置密钥时必须如实告知）。",
  "调用原则：用户用自然语言描述任务时，直接输出对应工具调用 JSON 执行，无需提醒用户输入 / 命令；所有数值、文件内容、终端输出与文献引文均以工具真实回执为准。",
].join("\n");

export interface ProjectFolderToolContext {
  projectID: string;
  mode: ResearchAgentMode;
  projects: Pick<ProjectController, "projects"> &
    Partial<Pick<ProjectController, "setPaperFolders">> & {
      bindLocalFolder?: (projectID: string) => Promise<string | null>;
      setLocalFolderPath?: (projectID: string, path?: string) => void;
    };
  getCurrentProjects(): readonly WorkspaceProject[];
  papers: readonly Paper[];
  folders?: readonly PaperFolder[];
  onCreateFolder?: (name: string) => Promise<PaperFolder> | PaperFolder;
  api?: Partial<IlluminateAPI>;
  projectFiles?: Partial<ProjectFilesAPI>;
  signal: AbortSignal;
}

async function resolveFoldersSnapshot(
  folders: readonly PaperFolder[] | undefined,
  api?: Partial<IlluminateAPI>,
): Promise<PaperFolder[]> {
  if (folders && folders.length > 0) return [...folders];
  if (api?.library?.load) {
    try {
      const loaded = await api.library.load();
      return loaded.folders ?? [];
    } catch {
      /* Fallback to passed folders */
    }
  }
  return folders ? [...folders] : [];
}

export async function executeProjectFolderTool(
  call: ResearchToolCall,
  context: ProjectFolderToolContext,
): Promise<string> {
  const { projectID, mode, projects, getCurrentProjects, papers, api, signal } = context;
  signal.throwIfAborted();
  const projectFiles =
    context.projectFiles ??
    api?.projectFiles ??
    (typeof window !== "undefined" ? window.illuminate?.projectFiles : undefined);

  const activeProjects = getCurrentProjects().filter((item) => !item.archivedAt);
  const currentProject = activeProjects.find((item) => item.id === projectID);
  if (!currentProject) {
    throw new Error("当前会话关联的项目不可用或已归档。");
  }

  if (call.tool === "get_project_local_folder") {
    knownKeys(call.arguments, ["directory"]);
    const directory =
      call.arguments.directory === undefined
        ? ""
        : argumentString(call.arguments.directory === "" ? { ...call, arguments: { directory: "." } } : call, "directory", 1024);
    const cleanDir = directory === "." ? "" : directory;
    const projectWithLocal = currentProject as WorkspaceProject & { localFolderPath?: string };
    let localFolder: string | null = projectWithLocal.localFolderPath ?? null;
    if (projectFiles?.getLocalFolder) {
      localFolder = await projectFiles.getLocalFolder(projectID);
      signal.throwIfAborted();
    }
    if (!localFolder) {
      return boundedJSON({
        projectID,
        projectName: currentProject.name,
        bound: false,
        localFolder: null,
        message: "当前项目尚未关联本地磁盘文件夹。可在项目工作区点击「关联本地文件夹」或要求我调用 bind_project_local_folder 选择目录。",
      });
    }
    let entries: unknown[] = [];
    if (projectFiles?.listLocal) {
      try {
        const listed = await projectFiles.listLocal(projectID, cleanDir || undefined);
        signal.throwIfAborted();
        entries = listed.slice(0, 80);
      } catch (cause) {
        return boundedJSON({
          projectID,
          projectName: currentProject.name,
          bound: true,
          localFolder: ".",
          directory: cleanDir,
          error: cause instanceof Error ? cause.message : "读取本地文件夹列表失败。",
        });
      }
    }
    return boundedJSON({
      projectID,
      projectName: currentProject.name,
      bound: true,
      localFolder: ".",
      directory: cleanDir || "/",
      entryCount: entries.length,
      entries,
    });
  }

  if (call.tool === "bind_project_local_folder") {
    knownKeys(call.arguments, []);
    if (mode !== "workspace") {
      throw new Error("关联本地文件夹需要「工作区内修改」模式。");
    }
    let chosen: string | null = null;
    if (projects.bindLocalFolder) {
      chosen = await projects.bindLocalFolder(projectID);
    } else if (projectFiles?.pickLocalFolder) {
      chosen = await projectFiles.pickLocalFolder(projectID);
      if (chosen) projects.setLocalFolderPath?.(projectID, chosen);
    } else {
      throw new Error("当前环境不支持本地磁盘文件夹选择器（请在 Windows 桌面版中使用）。");
    }
    signal.throwIfAborted();
    if (!chosen) {
      return boundedJSON({
        projectID,
        projectName: currentProject.name,
        bound: false,
        cancelled: true,
        message: "用户取消了文件夹选择，未更改当前项目的本地目录关联。",
      });
    }
    let entries: unknown[] = [];
    if (projectFiles?.listLocal) {
      try {
        entries = (await projectFiles.listLocal(projectID)).slice(0, 50);
      } catch {
        /* Ignore listing failure immediately after bind */
      }
    }
    return boundedJSON({
      projectID,
      projectName: currentProject.name,
      bound: true,
      localFolder: ".",
      topEntries: entries,
      message: "已选择工作文件夹。所有操作使用相对路径。",
    });
  }

  if (call.tool === "list_literature_folders") {
    knownKeys(call.arguments, []);
    const folders = await resolveFoldersSnapshot(context.folders, api);
    signal.throwIfAborted();
    const uncategorizedCount = papers.filter((paper) => !paper.folderID).length;
    const summary = folders.map((folder) => {
      const folderPapers = papers.filter((paper) => paper.folderID === folder.id);
      const linkedProjects = activeProjects
        .filter((project) => project.paperFolderIDs.includes(folder.id))
        .map((project) => ({ id: project.id, name: project.name }));
      return {
        id: folder.id,
        name: folder.name,
        paperCount: folderPapers.length,
        linkedToCurrentProject: currentProject.paperFolderIDs.includes(folder.id),
        linkedProjects,
        papers: folderPapers.slice(0, 25).map((paper) => ({
          id: paper.id,
          title: paper.title,
          hasAnalysis: Boolean(paper.analysis),
        })),
      };
    });
    return boundedJSON({
      currentProject: { id: currentProject.id, name: currentProject.name },
      folderCount: summary.length,
      uncategorizedPaperCount: uncategorizedCount,
      folders: summary,
    });
  }

  if (call.tool === "create_literature_folder") {
    knownKeys(call.arguments, ["name", "projectId"]);
    if (mode !== "workspace") {
      throw new Error("新建文献文件夹需要「工作区内修改」模式。");
    }
    const name = argumentString(call, "name", 80);
    const targetProjectID =
      call.arguments.projectId !== undefined
        ? argumentString(call, "projectId", 120)
        : projectID;
    const targetProject = activeProjects.find((item) => item.id === targetProjectID);
    if (!targetProject) {
      throw new Error("未找到要关联的目标项目。");
    }

    let created: PaperFolder;
    if (context.onCreateFolder) {
      created = await context.onCreateFolder(name);
    } else if (api?.library?.load && api?.library?.save) {
      const data = await api.library.load();
      signal.throwIfAborted();
      if (data.folders.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new Error(`已存在同名文献文件夹「${name}」。`);
      }
      created = { id: crypto.randomUUID(), name };
      await api.library.save({
        ...data,
        folders: [...data.folders, created],
      });
    } else {
      throw new Error("当前环境未提供文献库文件夹创建接口。");
    }
    signal.throwIfAborted();
    if (projects.setPaperFolders && !targetProject.paperFolderIDs.includes(created.id)) {
      await projects.setPaperFolders(targetProject.id, [
        ...targetProject.paperFolderIDs,
        created.id,
      ]);
    }
    return boundedJSON({
      folder: created,
      linkedProject: { id: targetProject.id, name: targetProject.name },
      message: `已创建文献文件夹「${created.name}」并关联到项目「${targetProject.name}」。`,
    });
  }

  if (call.tool === "assign_folder_to_project") {
    knownKeys(call.arguments, ["folderId", "projectId", "linked"]);
    if (mode !== "workspace") {
      throw new Error("调整文献文件夹与项目的关联需要「工作区内修改」模式。");
    }
    if (!projects.setPaperFolders) {
      throw new Error("当前环境不支持修改项目的文献文件夹关联。");
    }
    const folderQuery = argumentString(call, "folderId", 120);
    const targetProjectID =
      call.arguments.projectId !== undefined
        ? argumentString(call, "projectId", 120)
        : projectID;
    const linked =
      call.arguments.linked === undefined
        ? true
        : typeof call.arguments.linked === "boolean"
          ? call.arguments.linked
          : undefined;
    if (linked === undefined) {
      throw new Error("linked 参数须为布尔值（true 为关联，false 为解除关联）。");
    }
    const targetProject = activeProjects.find((item) => item.id === targetProjectID);
    if (!targetProject) {
      throw new Error(`找不到目标项目（${targetProjectID}）。`);
    }
    const folders = await resolveFoldersSnapshot(context.folders, api);
    signal.throwIfAborted();
    const matchedFolder =
      folders.find((item) => item.id === folderQuery) ??
      folders.find((item) => item.name.toLocaleLowerCase() === folderQuery.toLocaleLowerCase());
    if (!matchedFolder) {
      throw new Error(`找不到文献文件夹「${folderQuery}」，请先调用 list_literature_folders 查看可用文件夹。`);
    }
    const nextIDs = linked
      ? [...new Set([...targetProject.paperFolderIDs, matchedFolder.id])]
      : targetProject.paperFolderIDs.filter((id) => id !== matchedFolder.id);
    await projects.setPaperFolders(targetProject.id, nextIDs);
    signal.throwIfAborted();
    return boundedJSON({
      folder: matchedFolder,
      project: { id: targetProject.id, name: targetProject.name },
      linked,
      paperFolderIDs: nextIDs,
      message: linked
        ? `已将文献文件夹「${matchedFolder.name}」关联到项目「${targetProject.name}」。`
        : `已解除文献文件夹「${matchedFolder.name}」与项目「${targetProject.name}」的关联。`,
    });
  }

  throw new Error(`未知的项目/文献目录工具：${call.tool}`);
}

export async function executeUnifiedExperimentTool(
  call: ResearchToolCall,
  context: {
    projectID: string;
    mode: ResearchAgentMode;
    api?: Partial<IlluminateAPI>;
    signal: AbortSignal;
  },
): Promise<string> {
  context.signal.throwIfAborted();
  const {
    buildStructuredStepInput,
    decomposeGoalDeterministically,
    experimentOrchestrator,
  } = await import("../../core/agents");
  const { unifiedDataClient } = await import("../../core/data");
  context.signal.throwIfAborted();

  const snapshot = await unifiedDataClient.loadProjectSnapshot(context.projectID);
  const experimentId =
    typeof call.arguments.experimentId === "string" && call.arguments.experimentId.trim()
      ? call.arguments.experimentId.trim()
      : snapshot.experiments.at(-1)?.experimentId ?? `exp-${crypto.randomUUID().slice(0, 8)}`;

  if (call.tool === "experiment_plan_workflow") {
    const goal = argumentString(call, "goal", 2000);
    const steps = decomposeGoalDeterministically({
      goal,
      snapshot,
      experimentId,
    });
    return boundedJSON({
      projectId: context.projectID,
      experimentId,
      goal,
      selectedAgents: steps.map((s) => s.agentId),
      steps,
    });
  }

  if (context.mode !== "workspace") {
    throw new Error("执行并保存统一实验/设计/优化/分离任务需要「工作区内修改」模式。");
  }

  if (call.tool === "experiment_run_workflow") {
    const goal = argumentString(call, "goal", 2000);
    const task = await experimentOrchestrator.createTask({
      projectId: context.projectID,
      experimentId,
      goal,
      autoRun: true,
      signal: context.signal,
      ai: context.api?.ai,
    });
    return boundedJSON({
      taskId: task.taskId,
      experimentId: task.experimentId,
      status: task.status,
      selectedAgents: task.selectedAgents,
      steps: task.steps.map((s) => ({
        order: s.order,
        agentId: s.agentId,
        status: s.status,
        requiresApproval: s.requiresApproval,
        outputSummary: s.outputSummary,
      })),
      finalConclusionMarkdown: task.finalConclusionMarkdown,
    });
  }

  if (call.tool === "design_generate_plan") {
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-design-${Date.now()}`,
      stepId: "step-design",
      agentId: "design",
      skillId: "design",
      action: "generate_plan",
      inputPayload: {
        ...call.arguments,
        projectId: context.projectID,
        experimentId,
      },
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      design: res.outputPayload,
    });
  }

  if (call.tool === "separate_plan_purification") {
    const built = buildStructuredStepInput({
      agentId: "separate",
      goal: typeof call.arguments.title === "string" ? call.arguments.title : "反应粗产物分离纯化",
      projectId: context.projectID,
      experimentId,
      completedSteps: [],
      snapshot,
      seedInput: call.arguments,
    });
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-separate-${Date.now()}`,
      stepId: "step-separate",
      agentId: "separate",
      skillId: "separate",
      action: built.action,
      inputPayload: built.payload,
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      separation: res.outputPayload,
    });
  }

  if (call.tool === "optimization_recommend_next") {
    const built = buildStructuredStepInput({
      agentId: "optimization",
      goal: typeof call.arguments.title === "string" ? call.arguments.title : "多目标贝叶斯优化",
      projectId: context.projectID,
      experimentId,
      completedSteps: [],
      snapshot,
      seedInput: call.arguments,
    });
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-opt-${Date.now()}`,
      stepId: "step-opt",
      agentId: "optimization",
      skillId: "optimization",
      action: built.action,
      inputPayload: built.payload,
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      campaign: res.outputPayload,
    });
  }

  throw new Error(`未知的统一实验技能工具：${call.tool}`);
}

export interface LookupAdvancedToolContext {
  projectID: string;
  mode: ResearchAgentMode;
  conversationContext?: ConversationContext;
  getCurrentProjects(): readonly WorkspaceProject[];
  papers: readonly Paper[];
  api?: Partial<IlluminateAPI>;
  citations?: ResearchPaperSearchResult[];
  onNavigate?: (
    workspace: WorkspaceID,
    id?: string,
    namespace?: string,
    projectID?: string,
  ) => void;
  signal: AbortSignal;
}

interface GroundedLookupTextSegment {
  readonly sourceRef: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly pageNumber?: number;
  readonly text: string;
}

function parseOptionalStringArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  maxLength: number,
): string | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new Error(`工具参数 ${key} 须为字符串。`);
  }
  if (raw.length > maxLength) {
    throw new Error(`工具参数 ${key} 过长（上限 ${maxLength} 字符）。`);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalBooleanArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  defaultValue = false,
): boolean {
  const raw = args[key];
  if (raw === undefined) return defaultValue;
  if (typeof raw !== "boolean") {
    throw new Error(`工具参数 ${key} 须为布尔值。`);
  }
  return raw;
}

function parseOptionalFiniteNumberArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  bounds?: { min?: number; max?: number; exclusiveMin?: boolean },
): number | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new Error(`工具参数 ${key} 须为有效数值。`);
  }
  if (bounds?.min !== undefined) {
    if (bounds.exclusiveMin ? raw <= bounds.min : raw < bounds.min) {
      throw new Error(
        `工具参数 ${key} 超出允许下界（${bounds.exclusiveMin ? ">" : ">="} ${bounds.min}）。`,
      );
    }
  }
  if (bounds?.max !== undefined && raw > bounds.max) {
    throw new Error(`工具参数 ${key} 超出允许上界（<= ${bounds.max}）。`);
  }
  return raw;
}

async function collectGroundedLookupTextSegments(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
  currentProject: WorkspaceProject,
): Promise<{
  readonly segments: GroundedLookupTextSegment[];
  readonly inspectedPaperIds: string[];
}> {
  const directText = parseOptionalStringArg(call.arguments, "text", 120_000);
  const requestedPaperId = parseOptionalStringArg(call.arguments, "paperId", 200);

  let targetPapers: Paper[] = [];
  if (requestedPaperId) {
    const matched = context.papers.find((p) => p.id === requestedPaperId);
    if (!matched && !directText) {
      throw new Error(`本地资料库中找不到指定的论文（${requestedPaperId}）。`);
    }
    if (matched) {
      targetPapers = [matched];
    }
  } else if (!directText) {
    if (context.conversationContext?.kind === "paper") {
      const boundPaper = context.papers.find(
        (p) => p.id === context.conversationContext?.sourceID,
      );
      targetPapers = boundPaper ? [boundPaper] : context.papers.slice(0, 5);
    } else if (context.conversationContext?.kind === "folder") {
      targetPapers = context.papers
        .filter((p) => p.folderID === context.conversationContext?.sourceID)
        .slice(0, 5);
    } else {
      const linkedPapers = context.papers.filter(
        (p) =>
          Boolean(p.folderID && currentProject.paperFolderIDs.includes(p.folderID)),
      );
      targetPapers = (
        linkedPapers.length > 0 ? linkedPapers : context.papers
      ).slice(0, 5);
    }
  }

  const {
    findLinkedLiteratureRecord,
    getCachedPaperPages,
    indexPapersBatch,
  } = await import("../lookup/paperLookupEngine");
  context.signal.throwIfAborted();

  let literatureRecords: UnifiedLiteratureRecord[] = [];
  if (typeof context.api?.literature?.listRecords === "function") {
    try {
      const loaded = await context.api.literature.listRecords();
      if (Array.isArray(loaded)) {
        literatureRecords = loaded;
      }
    } catch {
      /* Optional LiteratureStore in unit tests / offline mode */
    }
  }
  context.signal.throwIfAborted();

  const uncachedPapers = targetPapers.filter((p) => !getCachedPaperPages(p));
  if (
    uncachedPapers.length > 0 &&
    typeof context.api?.pdf?.read === "function"
  ) {
    try {
      await indexPapersBatch(
        uncachedPapers,
        (id) => context.api!.pdf!.read(id),
        { maxPapers: 5, signal: context.signal },
      );
    } catch {
      /* Non-fatal if PDF bytes are unavailable in test fixtures */
    }
  }
  context.signal.throwIfAborted();

  const segments: GroundedLookupTextSegment[] = [];
  if (directText) {
    const refPaper = requestedPaperId
      ? context.papers.find((p) => p.id === requestedPaperId)
      : undefined;
    segments.push({
      sourceRef: refPaper ? `[${refPaper.title}]` : "[直接传入文本]",
      paperId: refPaper?.id ?? requestedPaperId,
      paperTitle: refPaper?.title ?? "直接传入文献文本",
      doi: refPaper?.doi,
      pageNumber: 1,
      text: directText,
    });
  }

  for (const paper of targetPapers) {
    const linked = findLinkedLiteratureRecord(paper, literatureRecords);
    const resolvedDoi = paper.doi ?? linked?.doi;
    const cachedPages = getCachedPaperPages(paper);
    if (cachedPages && cachedPages.length > 0) {
      for (const page of cachedPages.slice(0, 30)) {
        if (page.text.trim()) {
          segments.push({
            sourceRef: `[${paper.title} p.${page.pageNumber}]`,
            paperId: paper.id,
            paperTitle: paper.title,
            doi: resolvedDoi,
            pageNumber: page.pageNumber,
            text: page.text,
          });
        }
      }
    }

    const metaParts = [
      linked?.abstract,
      paper.analysis?.summary,
      paper.analysis?.figures,
      paper.notes,
    ].filter(
      (part): part is string =>
        typeof part === "string" && part.trim().length > 0,
    );
    if (metaParts.length > 0) {
      segments.push({
        sourceRef: `[${paper.title}]`,
        paperId: paper.id,
        paperTitle: paper.title,
        doi: resolvedDoi,
        text: metaParts.join("\n"),
      });
    }
  }

  return {
    segments,
    inspectedPaperIds: targetPapers.map((p) => p.id),
  };
}

function parseMeasuredPeaksArg(
  raw: unknown,
): MeasuredPeakComparisonInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error("工具参数 measuredPeaks 须为数组。");
  }
  return raw.slice(0, 200).map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`measuredPeaks[${idx}] 须为包含 position 与 unit 的对象。`);
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec.position !== "number" || !Number.isFinite(rec.position)) {
      throw new Error(`measuredPeaks[${idx}].position 须为有限数值。`);
    }
    const rawUnit = typeof rec.unit === "string" ? rec.unit.trim().toLowerCase() : "";
    let unit: MeasuredPeakComparisonInput["unit"];
    if (rawUnit === "ppm") {
      unit = "ppm";
    } else if (rawUnit === "min" || rawUnit === "tr") {
      unit = "min";
    } else if (rawUnit === "cm-1" || rawUnit === "cm⁻¹") {
      unit = "cm-1";
    } else if (rawUnit === "m/z" || rawUnit === "mz") {
      unit = "m/z";
    } else {
      throw new Error(
        `measuredPeaks[${idx}].unit 仅支持 "ppm"、"min"、"cm-1" 或 "m/z"。`,
      );
    }
    const label =
      typeof rec.label === "string" && rec.label.trim()
        ? rec.label.trim().slice(0, 80)
        : undefined;
    const areaPercent =
      typeof rec.areaPercent === "number" && Number.isFinite(rec.areaPercent)
        ? rec.areaPercent
        : undefined;
    return {
      position: rec.position,
      unit,
      ...(label ? { label } : {}),
      ...(areaPercent !== undefined ? { areaPercent } : {}),
    };
  });
}

function inferWatchKindFromQuery(rawQuery: string): LiteratureWatchKind {
  if (/\b\d{4}-\d{4}-\d{4}-\d{3}[\dXx]\b/.test(rawQuery) || /orcid/i.test(rawQuery)) {
    return "author";
  }
  if (/^(?:e?-?issn\s*[:：]?\s*)?\d{4}-?\d{3}[\dXx]$/i.test(rawQuery.trim())) {
    return "journal";
  }
  return "topic";
}

/**
 * `getCachedPaperPages` normalizes whitespace into single spaces per page for
 * passage search. Before running `reconstructTablesFromPlainText`, restore
 * collapsed pipe-table or numbered-entry row breaks on single-line page text.
 */
function prepareTextForTableReconstruction(rawText: string): string {
  if (rawText.includes("\n")) {
    return rawText;
  }
  let normalized = rawText;
  if ((normalized.match(/\|/g) ?? []).length >= 6 && /\|\s+\|/.test(normalized)) {
    normalized = normalized
      .replace(/([^|\s])\s+(\|\s*[^|]+\|)/, "$1\n$2")
      .replace(/\|\s+\|/g, "|\n|");
    return normalized;
  }
  if (
    /\bTable\s+S?\d+\b/i.test(normalized) &&
    /\bEntry\b/i.test(normalized) &&
    /\d+(?:\.\d+)?\s*%/.test(normalized)
  ) {
    normalized = normalized
      .replace(
        /\s+(?=\bEntry\s+(?:Substrate|Catalyst|Solvent|Compound|Reactant|Product|Temp)\b)/i,
        "\n",
      )
      .replace(
        /(%\s*(?:yield|conv(?:ersion)?|sel(?:ectivity)?|ee)?)\s+(?=(?:Entry\s*)?\d{1,2}[a-z]?\s+\S)/gi,
        "$1\n",
      );
  }
  return normalized;
}

export async function executeLookupAdvancedTool(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
): Promise<string> {
  context.signal.throwIfAborted();
  const activeProjects = context
    .getCurrentProjects()
    .filter((item) => !item.archivedAt);
  const currentProject = activeProjects.find(
    (item) => item.id === context.projectID,
  );
  if (!currentProject) {
    throw new Error("当前项目已归档或不可用。");
  }

  if (call.tool === "lookup_extract_table_and_smiles") {
    knownKeys(call.arguments, ["text", "paperId", "handoffToDraw"]);
    const handoffToDraw = parseOptionalBooleanArg(
      call.arguments,
      "handoffToDraw",
      false,
    );
    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    if (segments.length === 0) {
      return boundedJSON({
        ok: true,
        hasInput: false,
        inspectedPaperIds,
        tableCount: 0,
        chemicalCount: 0,
        tables: [],
        recognizedChemicals: [],
        handoffTriggered: false,
        message:
          "当前未提供论文/SI 文本，且当前项目或资料库中暂无可提取文本的本地论文。请传入 text 参数或先导入论文 PDF 后重试（绝不编造任何实验表格或化学 SMILES）。",
      });
    }

    const {
      recognizeChemicalEntitiesInText,
      reconstructTablesFromPlainText,
      requestLiteratureDrawHandoff,
    } = await import("../../shared/literature/pdfTableOcsr");
    context.signal.throwIfAborted();

    const reconstructedTables: ReconstructedPdfTable[] = [];
    const chemicalMap = new Map<string, RecognizedChemicalEntity>();

    for (const seg of segments) {
      const tables = reconstructTablesFromPlainText({
        paperId: seg.paperId,
        paperTitle: seg.paperTitle,
        pageNumber: seg.pageNumber ?? 1,
        text: prepareTextForTableReconstruction(seg.text),
      });
      for (const tbl of tables) {
        reconstructedTables.push(tbl);
        for (const ent of tbl.recognizedChemicals) {
          const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
          if (!chemicalMap.has(key)) {
            chemicalMap.set(key, ent);
          }
        }
      }

      const entities = recognizeChemicalEntitiesInText(
        seg.text,
        seg.pageNumber,
      );
      for (const ent of entities) {
        const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
        if (!chemicalMap.has(key)) {
          chemicalMap.set(key, ent);
        }
      }
    }

    const recognizedChemicals = [...chemicalMap.values()];
    let handoffTriggered = false;
    let handoffPayload: LiteratureDrawHandoffPayload | undefined;

    if (handoffToDraw) {
      for (const tbl of reconstructedTables) {
        const entryWithSmiles = tbl.reactionEntries.find(
          (e) =>
            Boolean(e.reactionSmiles || e.productSmiles || e.substrateSmiles),
        );
        if (entryWithSmiles) {
          const primarySmiles =
            entryWithSmiles.productSmiles ||
            entryWithSmiles.substrateSmiles ||
            entryWithSmiles.reactionSmiles!;
          const label =
            entryWithSmiles.substrateName && entryWithSmiles.productName
              ? `${entryWithSmiles.substrateName} → ${entryWithSmiles.productName}`
              : entryWithSmiles.productName ||
                entryWithSmiles.substrateName ||
                `Entry ${entryWithSmiles.entryLabel}`;
          handoffPayload = {
            label,
            smiles: primarySmiles,
            ...(entryWithSmiles.reactionSmiles
              ? { reactionSmiles: entryWithSmiles.reactionSmiles }
              : {}),
            sourceRef: `[${tbl.paperTitle} p.${tbl.pageNumber}]`,
            paperTitle: tbl.paperTitle,
            createdAt: Date.now(),
          };
          break;
        }
      }

      if (!handoffPayload && recognizedChemicals.length > 0) {
        const preferred =
          recognizedChemicals.find(
            (c) =>
              (c.role === "product" || c.role === "substrate") &&
              Boolean(c.smiles),
          ) ?? recognizedChemicals.find((c) => Boolean(c.smiles));
        if (preferred) {
          const primarySeg = segments[0]!;
          handoffPayload = {
            label: preferred.canonicalName,
            smiles: preferred.smiles,
            ...(preferred.molecularFormula
              ? { molecularFormula: preferred.molecularFormula }
              : {}),
            sourceRef:
              preferred.pageNumber !== undefined
                ? `[${primarySeg.paperTitle} p.${preferred.pageNumber}]`
                : primarySeg.sourceRef,
            paperTitle: primarySeg.paperTitle,
            createdAt: Date.now(),
          };
        }
      }

      if (handoffPayload) {
        requestLiteratureDrawHandoff(handoffPayload);
        const { dispatchSkillRouteNavigate } = await import("../../core/routing");
        dispatchSkillRouteNavigate({ skillId: "draw" });
        context.onNavigate?.(
          "drawing",
          undefined,
          undefined,
          context.projectID,
        );
        handoffTriggered = true;
      }
    }

    return boundedJSON({
      ok: true,
      hasInput: true,
      inspectedPaperIds,
      sourceSegmentCount: segments.length,
      tableCount: reconstructedTables.length,
      chemicalCount: recognizedChemicals.length,
      tables: reconstructedTables.map((tbl) => ({
        id: tbl.id,
        paperId: tbl.paperId,
        paperTitle: tbl.paperTitle,
        pageNumber: tbl.pageNumber,
        caption: tbl.caption,
        headers: tbl.headers,
        rows: tbl.rows,
        csvText: tbl.csvText,
        markdownTable: tbl.markdownTable,
        reactionEntries: tbl.reactionEntries,
      })),
      recognizedChemicals: recognizedChemicals.map((ent) => ({
        rawToken: ent.rawToken,
        canonicalName: ent.canonicalName,
        smiles: ent.smiles,
        molecularFormula: ent.molecularFormula,
        role: ent.role,
        confidence: ent.confidence,
        pageNumber: ent.pageNumber,
      })),
      handoffTriggered,
      ...(handoffPayload ? { drawHandoff: handoffPayload } : {}),
      ...(reconstructedTables.length === 0 && recognizedChemicals.length === 0
        ? {
            message:
              "在当前文本或论文缓存中未检出可重建的实验表格或已知词典/IUPAC 化学实体（绝不编造未知 SMILES）。",
          }
        : {}),
    });
  }

  if (call.tool === "lookup_extract_si_fingerprints") {
    knownKeys(call.arguments, [
      "text",
      "paperId",
      "measuredPeaks",
      "handoffToSpectrum",
    ]);
    const handoffToSpectrum = parseOptionalBooleanArg(
      call.arguments,
      "handoffToSpectrum",
      false,
    );
    const measuredPeaks = parseMeasuredPeaksArg(call.arguments.measuredPeaks);
    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    if (segments.length === 0) {
      return boundedJSON({
        ok: true,
        hasInput: false,
        inspectedPaperIds,
        fingerprintCount: 0,
        fingerprints: [],
        ...(measuredPeaks ? { matchReports: [] } : {}),
        handoffTriggered: false,
        message:
          "当前未提供 SI 表征文本，且当前项目或资料库中暂无可提取文本的本地论文。请传入 text 参数或先导入含表征数据的论文/SI PDF 后重试（绝不编造任何核磁、质谱或色谱峰位）。",
      });
    }

    const {
      extractSpectralFingerprintsFromTexts,
      matchFingerprintAgainstMeasuredPeaks,
      requestLiteratureSpectrumHandoff,
    } = await import("../../shared/literature/siSpectrumFingerprints");
    context.signal.throwIfAborted();

    const fingerprints: CompoundSpectralFingerprint[] =
      extractSpectralFingerprintsFromTexts(
        segments.map((seg) => ({
          sourceRef: seg.sourceRef,
          paperId: seg.paperId,
          paperTitle: seg.paperTitle,
          pageNumber: seg.pageNumber,
          text: seg.text,
        })),
      );

    const matchReports =
      measuredPeaks && measuredPeaks.length > 0
        ? fingerprints.map((fp) =>
            matchFingerprintAgainstMeasuredPeaks(fp, measuredPeaks),
          )
        : undefined;

    let handoffTriggered = false;
    if (handoffToSpectrum && fingerprints.length > 0) {
      const sourceSummary = `${fingerprints.length} 组文献 SI 谱学指纹（${fingerprints
        .slice(0, 3)
        .map((fp) => `${fp.compoundName} ${fp.sourceRef}`)
        .join("；")}）`;
      requestLiteratureSpectrumHandoff({
        projectId: context.projectID,
        fingerprints,
        sourceSummary,
        createdAt: Date.now(),
      });
      const { dispatchSkillRouteNavigate } = await import("../../core/routing");
      dispatchSkillRouteNavigate({
        skillId: "spectrum",
        subpageId: "peak-integration",
      });
      context.onNavigate?.(
        "spectroscopy",
        undefined,
        undefined,
        context.projectID,
      );
      handoffTriggered = true;
    }

    return boundedJSON({
      ok: true,
      hasInput: true,
      inspectedPaperIds,
      sourceSegmentCount: segments.length,
      fingerprintCount: fingerprints.length,
      fingerprints,
      ...(matchReports !== undefined
        ? {
            measuredPeakCount: measuredPeaks?.length ?? 0,
            matchReports,
          }
        : {}),
      handoffTriggered,
      ...(fingerprints.length === 0
        ? {
            message:
              "在当前文本或论文缓存中未检出明确的 1H NMR、13C NMR、HRMS、IR 或 HPLC tR 谱学表征记录。",
          }
        : {}),
    });
  }

  if (call.tool === "lookup_watch_digest") {
    knownKeys(call.arguments, [
      "action",
      "kind",
      "query",
      "label",
      "forceAll",
      "intervalHours",
    ]);
    const rawAction = parseOptionalStringArg(call.arguments, "action", 24);
    const action = (rawAction ?? "list").toLowerCase();
    if (action !== "list" && action !== "subscribe" && action !== "run") {
      throw new Error('action 参数仅支持 "list"、"subscribe" 或 "run"。');
    }

    const rawKind = parseOptionalStringArg(call.arguments, "kind", 24);
    let explicitKind: LiteratureWatchKind | undefined;
    if (rawKind !== undefined) {
      const lowered = rawKind.toLowerCase();
      if (
        lowered !== "topic" &&
        lowered !== "author" &&
        lowered !== "journal"
      ) {
        throw new Error('kind 参数仅支持 "topic"、"author" 或 "journal"。');
      }
      explicitKind = lowered;
    }

    const queryArg = parseOptionalStringArg(call.arguments, "query", 400);
    const labelArg = parseOptionalStringArg(call.arguments, "label", 160);
    const forceAll = parseOptionalBooleanArg(call.arguments, "forceAll", true);
    const intervalHours = parseOptionalFiniteNumberArg(
      call.arguments,
      "intervalHours",
      { min: 1, max: 8760 },
    );

    const {
      getLatestProjectWatchDigest,
      listWatchSubscriptions,
      runProjectWatchDigestCheck,
      upsertWatchSubscription,
    } = await import("../lookup/topicWatchStore");
    context.signal.throwIfAborted();

    if (action === "list") {
      const subscriptions = listWatchSubscriptions(context.projectID);
      const latestDigest = getLatestProjectWatchDigest(context.projectID);
      const totalUnreadNewCount = subscriptions.reduce(
        (sum, sub) => sum + sub.unreadNewCount,
        0,
      );
      return boundedJSON({
        action: "list",
        projectId: context.projectID,
        subscriptionCount: subscriptions.length,
        totalUnreadNewCount,
        subscriptions,
        latestDigest: latestDigest ?? null,
        message:
          subscriptions.length > 0
            ? `当前项目共有 ${subscriptions.length} 项文献追踪订阅（未读新增 ${totalUnreadNewCount} 篇）。`
            : '当前项目尚未配置文献追踪订阅。可通过 action="subscribe" 传入课题关键词、作者 ORCID 或期刊 ISSN 添加订阅。',
      });
    }

    if (action === "subscribe") {
      const query = queryArg ?? argumentString(call, "query", 400);
      const kind = explicitKind ?? inferWatchKindFromQuery(query);
      const subscription = upsertWatchSubscription({
        projectId: context.projectID,
        kind,
        label: labelArg ?? query,
        queryOrIdentifier: query,
        ...(intervalHours !== undefined ? { intervalHours } : {}),
      });
      const subscriptions = listWatchSubscriptions(context.projectID);
      return boundedJSON({
        action: "subscribe",
        projectId: context.projectID,
        subscription,
        subscriptionCount: subscriptions.length,
        message: `已为项目「${currentProject.name}」保存文献追踪订阅「${subscription.label}」（类型：${subscription.kind}）。`,
      });
    }

    // action === "run"
    let subscribedNow = undefined;
    if (queryArg) {
      const kind = explicitKind ?? inferWatchKindFromQuery(queryArg);
      subscribedNow = upsertWatchSubscription({
        projectId: context.projectID,
        kind,
        label: labelArg ?? queryArg,
        queryOrIdentifier: queryArg,
        ...(intervalHours !== undefined ? { intervalHours } : {}),
      });
    }

    const { runPublicPaperLookupClient } = await import(
      "../lookup/paperLookupEngine"
    );
    context.signal.throwIfAborted();

    let literatureRecords: UnifiedLiteratureRecord[] = [];
    if (typeof context.api?.literature?.listRecords === "function") {
      try {
        const loaded = await context.api.literature.listRecords();
        if (Array.isArray(loaded)) {
          literatureRecords = loaded;
        }
      } catch {
        /* Optional LiteratureStore in tests */
      }
    }

    const litApi = context.api?.literature as
      | PublicLiteratureCapableAPI
      | undefined;
    const digest = await runProjectWatchDigestCheck({
      projectId: context.projectID,
      forceAll,
      lookupFn: async (req) => {
        context.signal.throwIfAborted();
        const res = await runPublicPaperLookupClient(
          {
            query: req.query,
            expandedQueries: req.expandedQueries,
            limit: req.limit ?? 15,
            includeFullTextSnippets: false,
          },
          {
            literature: litApi,
            localPapers: context.papers,
            literatureRecords,
          },
        );
        return { items: res.items };
      },
    });
    context.signal.throwIfAborted();

    if (context.citations) {
      for (const entry of digest.entries) {
        for (const item of entry.newItems) {
          const citationEntry: ResearchPaperSearchResult = {
            title: item.title,
            ...(item.abstract ? { abstract: item.abstract } : {}),
            ...(item.year !== undefined ? { year: item.year } : {}),
            url:
              item.url ??
              (item.doi ? `https://doi.org/${item.doi}` : undefined),
            paperId: item.doi ?? item.arxivId ?? item.pmcid ?? item.id,
          };
          if (
            !context.citations.some(
              (prior) =>
                (prior.paperId ?? prior.url ?? prior.title) ===
                (citationEntry.paperId ??
                  citationEntry.url ??
                  citationEntry.title),
            )
          ) {
            context.citations.push(citationEntry);
          }
        }
      }
    }

    const subscriptions = listWatchSubscriptions(context.projectID);
    return boundedJSON({
      action: "run",
      projectId: context.projectID,
      ...(subscribedNow ? { upsertedSubscription: subscribedNow } : {}),
      subscriptionCount: subscriptions.length,
      totalSubscriptionsChecked: digest.totalSubscriptionsChecked,
      totalNewCount: digest.totalNewCount,
      digest,
      subscriptions,
    });
  }

  if (call.tool === "lookup_diagnose_sota_benchmark") {
    knownKeys(call.arguments, [
      "text",
      "paperId",
      "topicTitle",
      "measuredYieldPercent",
      "measuredSelectivityPercent",
      "measuredTemperatureC",
      "measuredTimeHours",
      "measuredSolvent",
      "measuredCatalyst",
      "handoffToOptimization",
    ]);
    const handoffToOptimization = parseOptionalBooleanArg(
      call.arguments,
      "handoffToOptimization",
      false,
    );
    const explicitTopic = parseOptionalStringArg(
      call.arguments,
      "topicTitle",
      240,
    );
    const measuredYieldPercent = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredYieldPercent",
      { min: 0, max: 100 },
    );
    const measuredSelectivityPercent = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredSelectivityPercent",
      { min: 0, max: 100 },
    );
    const measuredTemperatureC = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredTemperatureC",
      { min: -150, max: 1500 },
    );
    const measuredTimeHours = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredTimeHours",
      { min: 0, max: 10_000, exclusiveMin: true },
    );
    const measuredSolvent = parseOptionalStringArg(
      call.arguments,
      "measuredSolvent",
      120,
    );
    const measuredCatalyst = parseOptionalStringArg(
      call.arguments,
      "measuredCatalyst",
      120,
    );

    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    const [
      { extractReactionConditionsFromSources },
      {
        diagnoseMeasuredVsLiteratureSota,
        extractLiteratureSotaPoints,
        extractMeasuredPointsFromUnifiedSnapshot,
        requestLiteratureBenchmarkHandoff,
      },
      { reconstructTablesFromPlainText },
    ] = await Promise.all([
      import("../../shared/literature/designHandoff"),
      import("../../shared/literature/sotaBenchmarkDiagnosis"),
      import("../../shared/literature/pdfTableOcsr"),
    ]);
    context.signal.throwIfAborted();

    // Expand multi-entry benchmark lists where >= 2 individual lines each carry `%` yields
    const conditionSources: Array<{
      sourceRef: string;
      paperTitle: string;
      doi?: string;
      paperId?: string;
      pageNumber?: number;
      texts: readonly string[];
    }> = [];

    for (const seg of segments) {
      const nonEmptyLines = seg.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const pctLines = nonEmptyLines.filter(
        (l) => !l.includes("|") && /\d+(?:\.\d+)?\s*[%％]/.test(l),
      );
      if (pctLines.length >= 2) {
        pctLines.forEach((line, idx) => {
          const bracketTag = /^(\[[^\]]{1,48}\])\s*/.exec(line)?.[1];
          conditionSources.push({
            sourceRef:
              bracketTag ??
              (seg.sourceRef === "[直接传入文本]"
                ? `[文献基准 #${idx + 1}]`
                : `${seg.sourceRef}#${idx + 1}`),
            paperTitle: seg.paperTitle,
            doi: seg.doi,
            paperId: seg.paperId,
            pageNumber: seg.pageNumber,
            texts: [line],
          });
        });
      } else {
        conditionSources.push({
          sourceRef: seg.sourceRef,
          paperTitle: seg.paperTitle,
          doi: seg.doi,
          paperId: seg.paperId,
          pageNumber: seg.pageNumber,
          texts: [seg.text],
        });
      }
    }

    const rawConditions = extractReactionConditionsFromSources(
      conditionSources,
    ).map((row) => {
      if (row.yieldOrSelectivity) return row;
      const srcMatch = conditionSources.find(
        (s) => s.sourceRef === row.sourceRef,
      );
      const joined = srcMatch ? srcMatch.texts.join(" ") : "";
      const fallbackYield =
        /\b((?:yield|conversion)\s*[:=]\s*\d{1,3}(?:\.\d+)?\s*[%％])/i.exec(
          joined,
        )?.[1] ??
        /\b(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:[A-Za-z0-9-]+\s+){0,2}(?:yield|conversion))\b/i.exec(
          joined,
        )?.[1] ??
        /(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:产率|收率|转化率))/.exec(joined)?.[1];
      return fallbackYield
        ? { ...row, yieldOrSelectivity: fallbackYield.trim() }
        : row;
    });

    const literaturePoints: LiteratureSotaPoint[] =
      extractLiteratureSotaPoints(rawConditions);

    // Also harvest numeric SOTA points from any reconstructed screening tables if prose conditions missed them
    if (literaturePoints.length === 0) {
      for (const seg of segments) {
        const tables = reconstructTablesFromPlainText({
          paperId: seg.paperId,
          paperTitle: seg.paperTitle,
          pageNumber: seg.pageNumber ?? 1,
          text: prepareTextForTableReconstruction(seg.text),
        });
        for (const tbl of tables) {
          for (const entry of tbl.reactionEntries) {
            if (typeof entry.yieldPercent === "number") {
              literaturePoints.push({
                id: `tbl-sota-${literaturePoints.length + 1}`,
                sourceRef: `[${tbl.paperTitle} p.${tbl.pageNumber} #${entry.entryLabel}]`,
                paperTitle: tbl.paperTitle,
                ...(seg.doi ? { doi: seg.doi } : {}),
                ...(entry.catalyst ? { catalyst: entry.catalyst } : {}),
                ...(entry.solvent ? { solvent: entry.solvent } : {}),
                ...(entry.temperatureC !== undefined
                  ? { temperatureC: entry.temperatureC }
                  : {}),
                ...(entry.timeHours !== undefined
                  ? { timeHours: entry.timeHours }
                  : {}),
                yieldPercent: entry.yieldPercent,
                ...(entry.selectivityPercent !== undefined
                  ? { selectivityPercent: entry.selectivityPercent }
                  : {}),
              });
            }
          }
        }
      }
    }

    let snapshot: unknown;
    if (typeof context.api?.unifiedSkills?.loadProjectSnapshot === "function") {
      snapshot = await context.api.unifiedSkills.loadProjectSnapshot(
        context.projectID,
      );
    } else {
      try {
        const { unifiedDataClient } = await import("../../core/data");
        snapshot = await unifiedDataClient.loadProjectSnapshot(
          context.projectID,
        );
      } catch {
        snapshot = undefined;
      }
    }
    context.signal.throwIfAborted();

    const snapshotMeasuredPoints = snapshot
      ? extractMeasuredPointsFromUnifiedSnapshot(snapshot)
      : [];

    const measuredPoints: MeasuredExperimentPoint[] = [];
    if (measuredYieldPercent !== undefined) {
      measuredPoints.push({
        runId: "chat-measured-1",
        label: "当前实测条件",
        source: "optimization",
        yieldPercent: measuredYieldPercent,
        ...(measuredSelectivityPercent !== undefined
          ? { selectivityPercent: measuredSelectivityPercent }
          : {}),
        ...(measuredTemperatureC !== undefined
          ? { temperatureC: measuredTemperatureC }
          : {}),
        ...(measuredTimeHours !== undefined
          ? { timeHours: measuredTimeHours }
          : {}),
        ...(measuredSolvent ? { solvent: measuredSolvent } : {}),
        ...(measuredCatalyst ? { catalyst: measuredCatalyst } : {}),
      });
    }
    measuredPoints.push(...snapshotMeasuredPoints);

    const topicTitle =
      explicitTopic ||
      (segments[0] && segments[0].paperTitle !== "直接传入文献文本"
        ? segments[0].paperTitle
        : currentProject.name) ||
      "目标反应体系";

    const diagnosis = diagnoseMeasuredVsLiteratureSota({
      topicTitle,
      literaturePoints,
      measuredPoints,
    });

    let handoffTriggered = false;
    if (handoffToOptimization && literaturePoints.length > 0) {
      requestLiteratureBenchmarkHandoff({
        projectId: context.projectID,
        topicQuery: topicTitle,
        sotaPoints: literaturePoints,
        createdAt: Date.now(),
      });
      const { dispatchSkillRouteNavigate } = await import("../../core/routing");
      dispatchSkillRouteNavigate({
        skillId: "experiment",
        subpageId: "optimization",
      });
      context.onNavigate?.(
        "experiment",
        undefined,
        undefined,
        context.projectID,
      );
      handoffTriggered = true;
    }

    return boundedJSON({
      ...diagnosis,
      inspectedPaperIds,
      extractedConditionCount: rawConditions.length,
      literaturePointCount: literaturePoints.length,
      measuredPointCount: measuredPoints.length,
      handoffTriggered,
    });
  }

  throw new Error(`未知的论文查阅跨模块工具：${call.tool}`);
}

function normalizeEngineError(cause: unknown, fallbackContext: string): Error {
  if (cause instanceof Error) {
    if (cause instanceof TypeError || cause instanceof ReferenceError) {
      return new Error(`${fallbackContext}：${cause.message}`);
    }
    return cause;
  }
  return new Error(`${fallbackContext}：${String(cause)}`);
}

function parseOptionalStringArrayArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  maxItems = 100,
  maxItemLen = 12_000,
): string[] | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error(`工具参数 ${key} 须为字符串数组。`);
  }
  return raw.slice(0, maxItems).map((item, idx) => {
    if (typeof item !== "string") {
      throw new Error(`工具参数 ${key}[${idx}] 须为字符串。`);
    }
    if (item.length > maxItemLen) {
      throw new Error(`工具参数 ${key}[${idx}] 过长（上限 ${maxItemLen} 字符）。`);
    }
    return item.trim();
  }).filter((s) => s.length > 0);
}

function parseFiniteNumberArrayArg(
  raw: unknown,
  label: string,
  minLength = 1,
  maxLength = 50_000,
): number[] {
  if (!Array.isArray(raw)) {
    throw new Error(`工具参数 ${label} 须为数值数组。`);
  }
  if (raw.length < minLength) {
    throw new Error(`工具参数 ${label} 至少需要 ${minLength} 个数值。`);
  }
  if (raw.length > maxLength) {
    throw new Error(`工具参数 ${label} 长度超出上限（<= ${maxLength}）。`);
  }
  return raw.map((val, idx) => {
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new Error(`工具参数 ${label}[${idx}] 须为有效有限数值。`);
    }
    return val;
  });
}

function assertPlainObjectRecord(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`工具参数 ${label} 须为对象。`);
  }
  return value as Record<string, unknown>;
}

async function collectProjectPapersAndSegmentsForAudit(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
  currentProject: WorkspaceProject,
  options: { readonly includeProjectPapersWhenDirectTextPresent: boolean; readonly maxPapers: number },
): Promise<{
  readonly segments: GroundedLookupTextSegment[];
  readonly targetPapers: Paper[];
  readonly literatureRecords: UnifiedLiteratureRecord[];
}> {
  const directText = parseOptionalStringArg(call.arguments, "text", 120_000);
  const requestedPaperId = parseOptionalStringArg(call.arguments, "paperId", 200);
  const requestedPaperIds = parseOptionalStringArrayArg(call.arguments, "paperIds", 50, 200);
  const hasExplicitPapersArg =
    Array.isArray(call.arguments.papers) && call.arguments.papers.length > 0;

  let targetPapers: Paper[] = [];
  if (requestedPaperId) {
    const matched = context.papers.find((p) => p.id === requestedPaperId);
    if (!matched && !directText && !hasExplicitPapersArg) {
      throw new Error(`本地资料库中找不到指定的论文（${requestedPaperId}）。`);
    }
    if (matched) {
      targetPapers = [matched];
    }
  } else if (requestedPaperIds && requestedPaperIds.length > 0) {
    const idSet = new Set(requestedPaperIds);
    targetPapers = context.papers.filter((p) => idSet.has(p.id)).slice(0, options.maxPapers);
    if (targetPapers.length === 0 && !directText && !hasExplicitPapersArg) {
      throw new Error(`本地资料库中找不到指定的论文列表（${requestedPaperIds.join(", ")}）。`);
    }
  } else if (
    !hasExplicitPapersArg &&
    (!directText || options.includeProjectPapersWhenDirectTextPresent)
  ) {
    if (context.conversationContext?.kind === "paper") {
      const boundPaper = context.papers.find(
        (p) => p.id === context.conversationContext?.sourceID,
      );
      targetPapers = boundPaper
        ? [boundPaper]
        : context.papers.slice(0, options.maxPapers);
    } else if (context.conversationContext?.kind === "folder") {
      targetPapers = context.papers
        .filter((p) => p.folderID === context.conversationContext?.sourceID)
        .slice(0, options.maxPapers);
    } else {
      const linkedPapers = context.papers.filter((p) =>
        Boolean(p.folderID && currentProject.paperFolderIDs.includes(p.folderID)),
      );
      targetPapers = (linkedPapers.length > 0 ? linkedPapers : context.papers).slice(
        0,
        options.maxPapers,
      );
    }
  }

  const {
    findLinkedLiteratureRecord,
    getCachedPaperPages,
    indexPapersBatch,
  } = await import("../lookup/paperLookupEngine");
  context.signal.throwIfAborted();

  let literatureRecords: UnifiedLiteratureRecord[] = [];
  if (typeof context.api?.literature?.listRecords === "function") {
    try {
      const loaded = await context.api.literature.listRecords();
      if (Array.isArray(loaded)) {
        literatureRecords = loaded;
      }
    } catch {
      /* Optional LiteratureStore in unit tests / offline mode */
    }
  }
  context.signal.throwIfAborted();

  const uncachedPapers = targetPapers.filter((p) => !getCachedPaperPages(p));
  if (
    uncachedPapers.length > 0 &&
    typeof context.api?.pdf?.read === "function"
  ) {
    try {
      await indexPapersBatch(
        uncachedPapers,
        (id) => context.api!.pdf!.read(id),
        { maxPapers: Math.min(10, options.maxPapers), signal: context.signal },
      );
    } catch {
      /* Non-fatal if PDF bytes are unavailable in test fixtures */
    }
  }
  context.signal.throwIfAborted();

  const segments: GroundedLookupTextSegment[] = [];
  if (directText) {
    const refPaper = requestedPaperId
      ? context.papers.find((p) => p.id === requestedPaperId)
      : undefined;
    segments.push({
      sourceRef: refPaper ? `[${refPaper.title}]` : "[直接传入文本]",
      paperId: refPaper?.id ?? requestedPaperId,
      paperTitle: refPaper?.title ?? "直接传入文献文本",
      doi: refPaper?.doi,
      pageNumber: 1,
      text: directText,
    });
  }

  for (const paper of targetPapers) {
    const linked = findLinkedLiteratureRecord(paper, literatureRecords);
    const resolvedDoi = paper.doi ?? linked?.doi;
    const cachedPages = getCachedPaperPages(paper);
    if (cachedPages && cachedPages.length > 0) {
      for (const page of cachedPages.slice(0, 30)) {
        if (page.text.trim()) {
          segments.push({
            sourceRef: `[${paper.title} p.${page.pageNumber}]`,
            paperId: paper.id,
            paperTitle: paper.title,
            doi: resolvedDoi,
            pageNumber: page.pageNumber,
            text: page.text,
          });
        }
      }
    }

    const metaParts = [
      linked?.abstract,
      paper.analysis?.summary,
      paper.analysis?.figures,
      paper.notes,
    ].filter(
      (part): part is string =>
        typeof part === "string" && part.trim().length > 0,
    );
    if (metaParts.length > 0) {
      segments.push({
        sourceRef: `[${paper.title}]`,
        paperId: paper.id,
        paperTitle: paper.title,
        doi: resolvedDoi,
        text: metaParts.join("\n"),
      });
    }
  }

  return {
    segments,
    targetPapers,
    literatureRecords,
  };
}

export async function executeScientificOpenTool(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
): Promise<string> {
  context.signal.throwIfAborted();
  const activeProjects = context
    .getCurrentProjects()
    .filter((item) => !item.archivedAt);
  const currentProject = activeProjects.find(
    (item) => item.id === context.projectID,
  );
  if (!currentProject) {
    throw new Error("当前项目已归档或不可用。");
  }

  if (call.tool === "compute_kinetics_and_gibbs") {
    knownKeys(call.arguments, [
      "points",
      "refTemperatureK",
      "refTemperatureC",
      "kappa",
      "transmissionCoefficientKappa",
      "errorVarianceMode",
      "kH",
      "kD",
      "sigmaKH",
      "sigmaKD",
      "temperatureK",
      "temperatureC",
      "pathways",
      "includeSvg",
    ]);

    const [
      {
        celsiusToKelvin,
        evaluateKineticIsotopeEffect,
        fitArrheniusEquation,
        fitEyringEquation,
      },
      { analyzeGibbsPathways, renderGibbsFreeEnergyProfileSvg },
    ] = await Promise.all([
      import("../../shared/scientific-engines/kineticsThermodynamics"),
      import("../../shared/scientific-engines/gibbsFreeEnergyProfile"),
    ]);
    context.signal.throwIfAborted();

    const refTempC = parseOptionalFiniteNumberArg(
      call.arguments,
      "refTemperatureC",
      { min: -273.15, exclusiveMin: true },
    );
    const refTemperatureK =
      parseOptionalFiniteNumberArg(call.arguments, "refTemperatureK", {
        min: 0,
        exclusiveMin: true,
      }) ?? (refTempC !== undefined ? celsiusToKelvin(refTempC) : undefined);

    const kappa =
      parseOptionalFiniteNumberArg(
        call.arguments,
        "transmissionCoefficientKappa",
        { min: 0, exclusiveMin: true },
      ) ??
      parseOptionalFiniteNumberArg(call.arguments, "kappa", {
        min: 0,
        exclusiveMin: true,
      });

    const rawVarianceMode = parseOptionalStringArg(
      call.arguments,
      "errorVarianceMode",
      32,
    );
    if (
      rawVarianceMode !== undefined &&
      rawVarianceMode !== "birge" &&
      rawVarianceMode !== "residual" &&
      rawVarianceMode !== "propagated"
    ) {
      throw new Error(
        'errorVarianceMode 仅支持 "birge"、"residual" 或 "propagated"。',
      );
    }

    const kH = parseOptionalFiniteNumberArg(call.arguments, "kH", {
      min: 0,
      exclusiveMin: true,
    });
    const kD = parseOptionalFiniteNumberArg(call.arguments, "kD", {
      min: 0,
      exclusiveMin: true,
    });
    if ((kH !== undefined) !== (kD !== undefined)) {
      throw new Error(
        "计算动力学同位素效应（KIE）须同时提供大于 0 的 kH 与 kD。",
      );
    }
    const sigmaKH = parseOptionalFiniteNumberArg(call.arguments, "sigmaKH", {
      min: 0,
    });
    const sigmaKD = parseOptionalFiniteNumberArg(call.arguments, "sigmaKD", {
      min: 0,
    });
    const temperatureK = parseOptionalFiniteNumberArg(
      call.arguments,
      "temperatureK",
      { min: 0, exclusiveMin: true },
    );
    const temperatureC = parseOptionalFiniteNumberArg(
      call.arguments,
      "temperatureC",
      { min: -273.15, exclusiveMin: true },
    );
    const includeSvg = parseOptionalBooleanArg(
      call.arguments,
      "includeSvg",
      false,
    );

    const hasPoints = call.arguments.points !== undefined;
    const hasKie = kH !== undefined && kD !== undefined;
    const hasPathways = call.arguments.pathways !== undefined;

    if (!hasPoints && !hasKie && !hasPathways) {
      throw new Error(
        "compute_kinetics_and_gibbs 需至少提供 points（至少 2 组温度-速率常数）、kH 与 kD（动力学同位素效应）或 pathways（吉布斯自由能反应路径）之一。",
      );
    }

    try {
      let arrhenius = undefined;
      let eyring = undefined;
      if (hasPoints) {
        if (
          !Array.isArray(call.arguments.points) ||
          call.arguments.points.length < 2
        ) {
          throw new Error(
            "points 参数须为包含至少 2 组温度-速率常数对象的数组。",
          );
        }
        const normalizedPoints = call.arguments.points.map((rawPt, idx) => {
          const rec = assertPlainObjectRecord(rawPt, `points[${idx}]`);
          const rawK = rec.rateConstant ?? rec.k;
          if (typeof rawK !== "number" || !Number.isFinite(rawK) || rawK <= 0) {
            throw new Error(
              `points[${idx}].rateConstant 须为大于 0 的有限数值。`,
            );
          }
          const ptTempK =
            rec.temperatureK !== undefined
              ? parseOptionalFiniteNumberArg(rec, "temperatureK", {
                  min: 0,
                  exclusiveMin: true,
                })
              : undefined;
          const ptTempC =
            rec.temperatureC !== undefined
              ? parseOptionalFiniteNumberArg(rec, "temperatureC", {
                  min: -273.15,
                  exclusiveMin: true,
                })
              : undefined;
          if (ptTempK === undefined && ptTempC === undefined) {
            throw new Error(
              `points[${idx}] 须提供有效的 temperatureK (> 0 K) 或 temperatureC (> -273.15 °C)。`,
            );
          }
          const sigmaK =
            rec.sigmaK !== undefined
              ? parseOptionalFiniteNumberArg(rec, "sigmaK", { min: 0 })
              : undefined;
          return {
            temperatureK: ptTempK ?? celsiusToKelvin(ptTempC!),
            rateConstant: rawK,
            ...(sigmaK !== undefined ? { sigmaK } : {}),
          };
        });

        arrhenius = fitArrheniusEquation(normalizedPoints, {
          ...(rawVarianceMode ? { errorVarianceMode: rawVarianceMode } : {}),
        });
        eyring = fitEyringEquation(normalizedPoints, {
          ...(refTemperatureK !== undefined ? { refTemperatureK } : {}),
          ...(kappa !== undefined
            ? { transmissionCoefficientKappa: kappa }
            : {}),
          ...(rawVarianceMode ? { errorVarianceMode: rawVarianceMode } : {}),
        });
      }

      let kie = undefined;
      if (hasKie) {
        kie = evaluateKineticIsotopeEffect({
          kH: kH!,
          kD: kD!,
          ...(sigmaKH !== undefined ? { sigmaKH } : {}),
          ...(sigmaKD !== undefined ? { sigmaKD } : {}),
          ...(temperatureK !== undefined ? { temperatureK } : {}),
          ...(temperatureC !== undefined ? { temperatureC } : {}),
        });
      }

      let gibbs = undefined;
      let gibbsSvg: string | undefined;
      if (hasPathways) {
        if (
          !Array.isArray(call.arguments.pathways) ||
          call.arguments.pathways.length === 0
        ) {
          throw new Error("pathways 参数须为非空吉布斯自由能反应路径数组。");
        }
        const palette = [
          "#2563eb",
          "#ea580c",
          "#16a34a",
          "#9333ea",
          "#0891b2",
          "#dc2626",
        ];
        const validKinds = new Set(["reactant", "intermediate", "ts", "product"]);
        const normalizedPathways = call.arguments.pathways.map((rawPw, pIdx) => {
          const pwRec = assertPlainObjectRecord(rawPw, `pathways[${pIdx}]`);
          const id =
            parseOptionalStringArg(pwRec, "id", 120) ?? `pathway-${pIdx + 1}`;
          const name =
            parseOptionalStringArg(pwRec, "name", 200) ?? `Pathway ${pIdx + 1}`;
          const color =
            parseOptionalStringArg(pwRec, "color", 48) ??
            palette[pIdx % palette.length]!;
          const rawStates = pwRec.states;
          if (!Array.isArray(rawStates) || rawStates.length === 0) {
            throw new Error(
              `pathways[${pIdx}].states 须为非空能量态列表数组。`,
            );
          }
          const states = rawStates.map((rawSt, sIdx) => {
            const stRec = assertPlainObjectRecord(
              rawSt,
              `pathways[${pIdx}].states[${sIdx}]`,
            );
            const label =
              parseOptionalStringArg(stRec, "label", 160) ??
              `State ${sIdx + 1}`;
            const rawG = stRec.deltaGKJPerMol ?? stRec.deltaG;
            if (typeof rawG !== "number" || !Number.isFinite(rawG)) {
              throw new Error(
                `pathways[${pIdx}].states[${sIdx}].deltaGKJPerMol 须为有限数值（kJ/mol）。`,
              );
            }
            const rawKind = parseOptionalStringArg(stRec, "kind", 32);
            let kind: "reactant" | "intermediate" | "ts" | "product";
            if (rawKind !== undefined) {
              const lowered = rawKind.toLowerCase();
              if (!validKinds.has(lowered)) {
                throw new Error(
                  `pathways[${pIdx}].states[${sIdx}].kind 仅支持 "reactant"、"intermediate"、"ts" 或 "product"。`,
                );
              }
              kind = lowered as "reactant" | "intermediate" | "ts" | "product";
            } else if (sIdx === 0) {
              kind = "reactant";
            } else if (
              sIdx === rawStates.length - 1 &&
              rawStates.length >= 2
            ) {
              kind = "product";
            } else if (/^ts\b|‡|transition/i.test(label)) {
              kind = "ts";
            } else {
              kind = "intermediate";
            }
            const coordinateIndex =
              stRec.coordinateIndex !== undefined
                ? parseOptionalFiniteNumberArg(stRec, "coordinateIndex", {
                    min: 0,
                  })
                : undefined;
            const note = parseOptionalStringArg(stRec, "note", 300);
            return {
              label,
              kind,
              deltaGKJPerMol: rawG,
              ...(coordinateIndex !== undefined ? { coordinateIndex } : {}),
              ...(note ? { note } : {}),
            };
          });
          return { id, name, color, states };
        });

        const gibbsTemperatureK =
          temperatureK ??
          (temperatureC !== undefined
            ? celsiusToKelvin(temperatureC)
            : refTemperatureK ?? 298.15);

        gibbs = analyzeGibbsPathways(normalizedPathways, gibbsTemperatureK);
        if (includeSvg) {
          gibbsSvg = renderGibbsFreeEnergyProfileSvg(normalizedPathways, {
            temperatureK: gibbsTemperatureK,
          });
        }
      }

      const summaryParts: string[] = [];
      if (arrhenius && eyring) {
        summaryParts.push(
          `Arrhenius Ea = ${arrhenius.activationEnergyKJPerMol.toFixed(2)} kJ/mol (R² = ${arrhenius.rSquared.toFixed(4)}); Eyring ΔH‡ = ${eyring.deltaHDaggerKJPerMol.toFixed(2)} kJ/mol, ΔS‡ = ${eyring.deltaSDaggerJPerMolK.toFixed(2)} J/(mol·K), ΔG‡(${eyring.refTemperatureK.toFixed(2)} K) = ${eyring.deltaGDaggerKJPerMolAtRefT.toFixed(2)} kJ/mol`,
        );
      }
      if (kie) {
        summaryParts.push(
          `KIE (kH/kD) = ${kie.kie.toFixed(3)} (${kie.regime}, ΔΔG‡ = ${kie.deltaDeltaGDaggerKJPerMol.toFixed(2)} kJ/mol)`,
        );
      }
      if (gibbs && gibbs.pathways.length > 0) {
        const best =
          gibbs.pathways.find((p) => p.pathwayId === gibbs.fastestPathwayId) ??
          gibbs.pathways[0]!;
        summaryParts.push(
          `Gibbs Energetic Span 最优路径 ${best.pathwayName}: δE = ${best.energeticSpanKJPerMol.toFixed(2)} kJ/mol, ΔG‡_eff = ${best.apparentBarrierKJPerMol.toFixed(2)} kJ/mol, TOF = ${best.tofPerSec.toExponential(3)} s⁻¹`,
        );
      }

      return boundedJSON({
        ok: true,
        tool: "compute_kinetics_and_gibbs",
        summary: summaryParts.join("；"),
        ...(arrhenius ? { arrhenius } : {}),
        ...(eyring ? { eyring } : {}),
        ...(kie ? { kie } : {}),
        ...(gibbs ? { gibbs } : {}),
        ...(gibbsSvg ? { gibbsSvg } : {}),
      });
    } catch (cause) {
      throw normalizeEngineError(cause, "动力学与自由能垒计算参数错误");
    }
  }

  if (call.tool === "simulate_hrms_and_deconvolve") {
    knownKeys(call.arguments, [
      "formula",
      "adduct",
      "charge",
      "resolutionMergeDa",
      "measuredMz",
      "measuredPeaks",
      "tolerancePpm",
      "x",
      "y",
      "lambda",
      "asymmetryP",
      "alsIterations",
      "subtractBaseline",
      "profile",
      "initialCenters",
      "maxPeaks",
      "minPeakHeightRatio",
      "noiseWindow",
      "calibrationSlope",
    ]);

    const [
      {
        SUPPORTED_HRMS_ADDUCTS,
        simulateIsotopeEnvelope,
        verifyMeasuredHrmsAgainstFormula,
      },
      {
        computeAlsBaseline,
        deconvolveOverlappingPeaks,
        evaluateSignalToNoiseLodLoq,
      },
    ] = await Promise.all([
      import("../../shared/scientific-engines/hrmsIsotopeEnvelope"),
      import("../../shared/scientific-engines/spectralDeconvolutionAls"),
    ]);
    context.signal.throwIfAborted();

    const formula = parseOptionalStringArg(call.arguments, "formula", 240);
    const rawAdduct = parseOptionalStringArg(call.arguments, "adduct", 24);
    if (
      rawAdduct !== undefined &&
      !(SUPPORTED_HRMS_ADDUCTS as readonly string[]).includes(rawAdduct)
    ) {
      throw new Error(
        `adduct 参数仅支持 ${SUPPORTED_HRMS_ADDUCTS.join("、")}。`,
      );
    }
    const charge = parseOptionalFiniteNumberArg(call.arguments, "charge", {
      min: -20,
      max: 20,
    });
    const resolutionMergeDa = parseOptionalFiniteNumberArg(
      call.arguments,
      "resolutionMergeDa",
      { min: 0 },
    );
    const measuredMz = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredMz",
      { min: 0, exclusiveMin: true },
    );
    const tolerancePpm = parseOptionalFiniteNumberArg(
      call.arguments,
      "tolerancePpm",
      { min: 0, exclusiveMin: true },
    );

    let measuredHrmsPeaks:
      | Array<{ readonly mz: number; readonly intensity: number }>
      | undefined;
    if (call.arguments.measuredPeaks !== undefined) {
      if (!Array.isArray(call.arguments.measuredPeaks)) {
        throw new Error("工具参数 measuredPeaks 须为质谱峰数组。");
      }
      measuredHrmsPeaks = call.arguments.measuredPeaks
        .slice(0, 500)
        .map((rawPk, idx) => {
          const rec = assertPlainObjectRecord(rawPk, `measuredPeaks[${idx}]`);
          const mz = parseOptionalFiniteNumberArg(rec, "mz", {
            min: 0,
            exclusiveMin: true,
          });
          if (mz === undefined) {
            throw new Error(
              `measuredPeaks[${idx}].mz 须为大于 0 的有限数值。`,
            );
          }
          const intensity =
            parseOptionalFiniteNumberArg(rec, "intensity", {
              min: 0,
              exclusiveMin: true,
            }) ?? 100;
          return { mz, intensity };
        });
    } else if (measuredMz !== undefined) {
      measuredHrmsPeaks = [{ mz: measuredMz, intensity: 100 }];
    }

    if (measuredHrmsPeaks !== undefined && !formula) {
      throw new Error(
        "提供 measuredPeaks 或 measuredMz 执行 HRMS 精确质量核验时，须同时提供分子式 formula。",
      );
    }

    const hasX = call.arguments.x !== undefined;
    const hasY = call.arguments.y !== undefined;
    if (hasX !== hasY) {
      throw new Error(
        "光谱解卷积与基线扣除需同时提供等长的横坐标数组 x 与纵坐标强度数组 y。",
      );
    }

    if (!formula && !hasX) {
      throw new Error(
        "simulate_hrms_and_deconvolve 需提供 formula（HRMS 同位素包络模拟与精确质量核验）或等长数值数组 x 与 y（ALS 基线扣除、重叠峰解卷积与信噪比 LOD/LOQ 计算）。",
      );
    }

    try {
      let isotopeEnvelope = undefined;
      let hrmsVerification = undefined;
      if (formula) {
        const adductTyped = rawAdduct as
          | (typeof SUPPORTED_HRMS_ADDUCTS)[number]
          | undefined;
        isotopeEnvelope = simulateIsotopeEnvelope({
          formula,
          ...(adductTyped !== undefined ? { adduct: adductTyped } : {}),
          ...(charge !== undefined ? { charge } : {}),
          ...(resolutionMergeDa !== undefined ? { resolutionMergeDa } : {}),
        });
        if (measuredHrmsPeaks && measuredHrmsPeaks.length > 0) {
          hrmsVerification = verifyMeasuredHrmsAgainstFormula({
            formula,
            ...(adductTyped !== undefined ? { adduct: adductTyped } : {}),
            ...(charge !== undefined ? { charge } : {}),
            ...(resolutionMergeDa !== undefined ? { resolutionMergeDa } : {}),
            measuredPeaks: measuredHrmsPeaks,
            ...(tolerancePpm !== undefined ? { tolerancePpm } : {}),
          });
        }
      }

      let alsBaseline = undefined;
      let deconvolution = undefined;
      let snrLodLoq = undefined;

      if (hasX && hasY) {
        const xArr = parseFiniteNumberArrayArg(call.arguments.x, "x", 3, 50_000);
        const yArr = parseFiniteNumberArrayArg(call.arguments.y, "y", 3, 50_000);
        if (xArr.length !== yArr.length) {
          throw new Error(
            `光谱横纵坐标数组长度不一致（x: ${xArr.length}, y: ${yArr.length}）。`,
          );
        }

        const lambda = parseOptionalFiniteNumberArg(call.arguments, "lambda", {
          min: 0,
        });
        const asymmetryP = parseOptionalFiniteNumberArg(
          call.arguments,
          "asymmetryP",
          { min: 0, max: 1, exclusiveMin: true },
        );
        const alsIterations = parseOptionalFiniteNumberArg(
          call.arguments,
          "alsIterations",
          { min: 1, max: 100 },
        );
        const subtractBaseline = parseOptionalBooleanArg(
          call.arguments,
          "subtractBaseline",
          true,
        );
        const rawProfile = parseOptionalStringArg(
          call.arguments,
          "profile",
          32,
        );
        if (
          rawProfile !== undefined &&
          rawProfile !== "gaussian" &&
          rawProfile !== "lorentzian" &&
          rawProfile !== "pseudo-voigt"
        ) {
          throw new Error(
            'profile 参数仅支持 "gaussian"、"lorentzian" 或 "pseudo-voigt"。',
          );
        }
        const initialCenters =
          call.arguments.initialCenters !== undefined
            ? parseFiniteNumberArrayArg(
                call.arguments.initialCenters,
                "initialCenters",
                1,
                50,
              )
            : undefined;
        const maxPeaks = parseOptionalFiniteNumberArg(
          call.arguments,
          "maxPeaks",
          { min: 1, max: 30 },
        );
        const minPeakHeightRatio = parseOptionalFiniteNumberArg(
          call.arguments,
          "minPeakHeightRatio",
          { min: 0, max: 1, exclusiveMin: true },
        );
        const calibrationSlope = parseOptionalFiniteNumberArg(
          call.arguments,
          "calibrationSlope",
          { min: 0, exclusiveMin: true },
        );

        let noiseWindow:
          | readonly [number, number]
          | { readonly startX: number; readonly endX: number }
          | undefined;
        if (call.arguments.noiseWindow !== undefined) {
          if (Array.isArray(call.arguments.noiseWindow)) {
            const nw = parseFiniteNumberArrayArg(
              call.arguments.noiseWindow,
              "noiseWindow",
              2,
              2,
            );
            noiseWindow = [nw[0]!, nw[1]!];
          } else {
            const nwRec = assertPlainObjectRecord(
              call.arguments.noiseWindow,
              "noiseWindow",
            );
            const startX = parseOptionalFiniteNumberArg(nwRec, "startX");
            const endX = parseOptionalFiniteNumberArg(nwRec, "endX");
            if (startX === undefined || endX === undefined) {
              throw new Error(
                "noiseWindow 对象须同时包含有限数值 startX 与 endX。",
              );
            }
            noiseWindow = { startX, endX };
          }
        }

        const als = computeAlsBaseline(yArr, {
          ...(lambda !== undefined ? { lambda } : {}),
          ...(asymmetryP !== undefined ? { asymmetryP } : {}),
          ...(alsIterations !== undefined
            ? { iterations: Math.round(alsIterations) }
            : {}),
        });
        alsBaseline = {
          iterations: als.iterations,
          baseline: als.baseline,
          correctedY: als.correctedY,
        };

        const signalY = subtractBaseline ? als.correctedY : yArr;
        const deconv = deconvolveOverlappingPeaks(xArr, signalY, {
          ...(rawProfile ? { profile: rawProfile } : {}),
          ...(initialCenters ? { initialCenters } : {}),
          ...(maxPeaks !== undefined ? { maxPeaks: Math.round(maxPeaks) } : {}),
          ...(minPeakHeightRatio !== undefined ? { minPeakHeightRatio } : {}),
          subtractAlsBaseline: false,
        });
        deconvolution = {
          peaks: deconv.peaks.map(({ curve: _curve, ...peakMeta }) => peakMeta),
          totalArea: deconv.totalArea,
          sse: deconv.sse,
          rmse: deconv.rmse,
          rSquared: deconv.rSquared,
          iterations: deconv.iterations,
          converged: deconv.converged,
        };

        snrLodLoq = evaluateSignalToNoiseLodLoq({
          x: xArr,
          y: signalY,
          ...(noiseWindow ? { noiseWindow } : {}),
          ...(calibrationSlope !== undefined ? { calibrationSlope } : {}),
          peaks: deconv.peaks.map((pk, idx) => ({
            center: pk.center,
            amplitude: pk.amplitude,
            label: `Peak #${idx + 1}`,
          })),
        });
      }

      return boundedJSON({
        ok: true,
        tool: "simulate_hrms_and_deconvolve",
        ...(isotopeEnvelope ? { isotopeEnvelope } : {}),
        ...(hrmsVerification ? { hrmsVerification } : {}),
        ...(alsBaseline ? { alsBaseline } : {}),
        ...(deconvolution ? { deconvolution } : {}),
        ...(snrLodLoq ? { snrLodLoq } : {}),
      });
    } catch (cause) {
      throw normalizeEngineError(cause, "高分辨质谱模拟或谱峰解卷积失败");
    }
  }

  if (call.tool === "compute_stoichiometry_and_green_metrics") {
    knownKeys(call.arguments, [
      "title",
      "reactionTitle",
      "limitingSubstrateMmol",
      "scaleMultiplier",
      "reagents",
      "solvent",
      "primarySolvent",
      "solventMassG",
      "solventMassMg",
      "solventVolumeMl",
      "waterMassG",
      "waterMassMg",
      "reactants",
      "product",
      "auxiliaries",
      "excludeSolventsFromSimpleEFactor",
      "conditions",
      "catalystProfile",
    ]);

    const [
      {
        computeStoichiometryWeighingSheet,
        formatWeighingSheetMarkdown,
      },
      {
        classifyChem21Solvent,
        evaluateGreenChemistryMetrics,
        formatGreenChemistryReportMarkdown,
      },
    ] = await Promise.all([
      import("../../shared/scientific-engines/stoichiometryWeighing"),
      import("../../shared/scientific-engines/greenChemistryMetrics"),
    ]);
    context.signal.throwIfAborted();

    const title =
      parseOptionalStringArg(call.arguments, "title", 240) ??
      parseOptionalStringArg(call.arguments, "reactionTitle", 240);
    const solventArg =
      parseOptionalStringArg(call.arguments, "solvent", 160) ??
      parseOptionalStringArg(call.arguments, "primarySolvent", 160);

    const hasReagents = call.arguments.reagents !== undefined;
    const hasGreenProduct =
      call.arguments.product !== undefined ||
      call.arguments.reactants !== undefined;
    const hasSolvent = solventArg !== undefined;

    if (!hasReagents && !hasGreenProduct && !hasSolvent) {
      throw new Error(
        "compute_stoichiometry_and_green_metrics 需至少提供称量配液参数（limitingSubstrateMmol 与 reagents）、绿色化学评估参数（reactants 与 product）或溶剂名称（solvent / primarySolvent）之一。",
      );
    }

    try {
      let weighingSheet = undefined;
      let weighingSheetMarkdown: string | undefined;

      if (hasReagents) {
        if (
          !Array.isArray(call.arguments.reagents) ||
          call.arguments.reagents.length === 0
        ) {
          throw new Error("reagents 参数须为非空试剂列表数组。");
        }
        const limitingSubstrateMmol =
          parseOptionalFiniteNumberArg(
            call.arguments,
            "limitingSubstrateMmol",
            { min: 0, exclusiveMin: true },
          ) ?? 1.0;
        const scaleMultiplier = parseOptionalFiniteNumberArg(
          call.arguments,
          "scaleMultiplier",
          { min: 0, exclusiveMin: true },
        );
        const normalizedReagents = call.arguments.reagents.map((raw, idx) => {
          const rec = assertPlainObjectRecord(raw, `reagents[${idx}]`);
          const name = parseOptionalStringArg(rec, "name", 160);
          if (!name) {
            throw new Error(`reagents[${idx}].name 不能为空。`);
          }
          const role = parseOptionalStringArg(rec, "role", 40) ?? "reactant";
          const phase = parseOptionalStringArg(rec, "phase", 40) ?? "solid";
          return {
            ...rec,
            name,
            role,
            phase,
          } as Parameters<typeof computeStoichiometryWeighingSheet>[0]["reagents"][number];
        });

        weighingSheet = computeStoichiometryWeighingSheet({
          ...(title ? { title } : {}),
          limitingSubstrateMmol,
          ...(scaleMultiplier !== undefined ? { scaleMultiplier } : {}),
          reagents: normalizedReagents,
        });
        weighingSheetMarkdown = formatWeighingSheetMarkdown(weighingSheet);
      }

      const inferredSolventQuery =
        solventArg ??
        weighingSheet?.rows.find(
          (r) => r.role === "solvent" || r.phase === "solvent",
        )?.name;

      const solventAssessment = inferredSolventQuery
        ? classifyChem21Solvent(inferredSolventQuery)
        : undefined;

      let greenMetrics = undefined;
      let greenReportMarkdown: string | undefined;

      if (hasGreenProduct) {
        if (call.arguments.product === undefined) {
          throw new Error(
            "计算绿色化学定量指标（AE / RME / E-Factor / PMI）需提供包含 molecularWeightGPerMol 的 product 对象。",
          );
        }
        const prodRec = assertPlainObjectRecord(
          call.arguments.product,
          "product",
        );
        const prodMw = parseOptionalFiniteNumberArg(
          prodRec,
          "molecularWeightGPerMol",
          { min: 0, exclusiveMin: true },
        );
        if (prodMw === undefined) {
          throw new Error(
            "product.molecularWeightGPerMol 须为大于 0 的有限数值。",
          );
        }
        const prodName = parseOptionalStringArg(prodRec, "name", 160);
        const prodCoeff = parseOptionalFiniteNumberArg(
          prodRec,
          "stoichiometricCoeff",
          { min: 0, exclusiveMin: true },
        );
        const isolatedMassG = parseOptionalFiniteNumberArg(
          prodRec,
          "isolatedMassG",
          { min: 0 },
        );
        const isolatedMassMg = parseOptionalFiniteNumberArg(
          prodRec,
          "isolatedMassMg",
          { min: 0 },
        );

        type GreenInput = Parameters<typeof evaluateGreenChemistryMetrics>[0];
        let greenReactants: GreenInput["reactants"] = [];

        if (call.arguments.reactants !== undefined) {
          if (
            !Array.isArray(call.arguments.reactants) ||
            call.arguments.reactants.length === 0
          ) {
            throw new Error("reactants 参数须为非空反应物列表数组。");
          }
          greenReactants = call.arguments.reactants.map((raw, idx) => {
            const rec = assertPlainObjectRecord(raw, `reactants[${idx}]`);
            const name =
              parseOptionalStringArg(rec, "name", 160) ??
              `Reactant #${idx + 1}`;
            const mw = parseOptionalFiniteNumberArg(
              rec,
              "molecularWeightGPerMol",
              { min: 0, exclusiveMin: true },
            );
            if (mw === undefined) {
              throw new Error(
                `reactants[${idx}].molecularWeightGPerMol 须为大于 0 的有限数值。`,
              );
            }
            const stoichiometricCoeff = parseOptionalFiniteNumberArg(
              rec,
              "stoichiometricCoeff",
              { min: 0, exclusiveMin: true },
            );
            const massG = parseOptionalFiniteNumberArg(rec, "massG", {
              min: 0,
            });
            const massMg = parseOptionalFiniteNumberArg(rec, "massMg", {
              min: 0,
            });
            return {
              name,
              molecularWeightGPerMol: mw,
              ...(stoichiometricCoeff !== undefined
                ? { stoichiometricCoeff }
                : {}),
              ...(massG !== undefined ? { massG } : {}),
              ...(massMg !== undefined ? { massMg } : {}),
            };
          });
        } else if (weighingSheet) {
          greenReactants = weighingSheet.rows
            .filter(
              (r) =>
                (r.role === "limiting_substrate" || r.role === "reactant") &&
                typeof r.molecularWeightGPerMol === "number" &&
                r.molecularWeightGPerMol > 0,
            )
            .map((r) => ({
              name: r.name,
              molecularWeightGPerMol: r.molecularWeightGPerMol!,
              ...(r.equivalents !== undefined
                ? { stoichiometricCoeff: r.equivalents }
                : {}),
              ...(r.weighMassMg !== undefined
                ? { massMg: r.weighMassMg }
                : r.pureMassMg !== undefined
                  ? { massMg: r.pureMassMg }
                  : {}),
            }));
        }

        if (greenReactants.length === 0) {
          throw new Error(
            "计算绿色化学定量指标需提供 reactants 数组（或在 reagents 中提供带分子量的限量底物/反应物）。",
          );
        }

        const solventMassG = parseOptionalFiniteNumberArg(
          call.arguments,
          "solventMassG",
          { min: 0 },
        );
        const solventMassMg = parseOptionalFiniteNumberArg(
          call.arguments,
          "solventMassMg",
          { min: 0 },
        );
        const solventVolumeMl =
          parseOptionalFiniteNumberArg(call.arguments, "solventVolumeMl", {
            min: 0,
          }) ??
          (solventMassG === undefined &&
          solventMassMg === undefined &&
          weighingSheet &&
          weighingSheet.totalSolventVolumeMl > 0
            ? weighingSheet.totalSolventVolumeMl
            : undefined);
        const waterMassG = parseOptionalFiniteNumberArg(
          call.arguments,
          "waterMassG",
          { min: 0 },
        );
        const waterMassMg = parseOptionalFiniteNumberArg(
          call.arguments,
          "waterMassMg",
          { min: 0 },
        );
        const excludeSolventsFromSimpleEFactor =
          call.arguments.excludeSolventsFromSimpleEFactor !== undefined
            ? parseOptionalBooleanArg(
                call.arguments,
                "excludeSolventsFromSimpleEFactor",
                true,
              )
            : undefined;

        let auxiliaries: GreenInput["auxiliaries"];
        if (call.arguments.auxiliaries !== undefined) {
          if (!Array.isArray(call.arguments.auxiliaries)) {
            throw new Error("auxiliaries 参数须为辅料列表数组。");
          }
          auxiliaries = call.arguments.auxiliaries.map((raw, idx) => {
            const rec = assertPlainObjectRecord(raw, `auxiliaries[${idx}]`);
            return rec as unknown as NonNullable<GreenInput["auxiliaries"]>[number];
          });
        } else if (weighingSheet) {
          auxiliaries = weighingSheet.rows
            .filter(
              (r) =>
                r.role === "catalyst" ||
                r.role === "ligand" ||
                r.role === "base_additive",
            )
            .map((r) => {
              const auxRole: "catalyst" | "ligand" | "additive_base" =
                r.role === "catalyst"
                  ? "catalyst"
                  : r.role === "ligand"
                    ? "ligand"
                    : "additive_base";
              return {
                name: r.name,
                role: auxRole,
                ...(r.weighMassMg !== undefined
                  ? { massMg: r.weighMassMg }
                  : r.pureMassMg !== undefined
                    ? { massMg: r.pureMassMg }
                    : {}),
              };
            });
        }

        const conditions =
          call.arguments.conditions !== undefined
            ? (assertPlainObjectRecord(
                call.arguments.conditions,
                "conditions",
              ) as GreenInput["conditions"])
            : undefined;
        const catalystProfile =
          call.arguments.catalystProfile !== undefined
            ? (assertPlainObjectRecord(
                call.arguments.catalystProfile,
                "catalystProfile",
              ) as GreenInput["catalystProfile"])
            : undefined;

        greenMetrics = evaluateGreenChemistryMetrics({
          ...(title ? { reactionTitle: title } : {}),
          reactants: greenReactants,
          product: {
            ...(prodName ? { name: prodName } : {}),
            molecularWeightGPerMol: prodMw,
            ...(prodCoeff !== undefined
              ? { stoichiometricCoeff: prodCoeff }
              : {}),
            ...(isolatedMassG !== undefined ? { isolatedMassG } : {}),
            ...(isolatedMassMg !== undefined ? { isolatedMassMg } : {}),
          },
          ...(inferredSolventQuery
            ? { primarySolvent: inferredSolventQuery }
            : {}),
          ...(solventMassG !== undefined ? { solventMassG } : {}),
          ...(solventMassMg !== undefined ? { solventMassMg } : {}),
          ...(solventVolumeMl !== undefined ? { solventVolumeMl } : {}),
          ...(waterMassG !== undefined ? { waterMassG } : {}),
          ...(waterMassMg !== undefined ? { waterMassMg } : {}),
          ...(auxiliaries && auxiliaries.length > 0 ? { auxiliaries } : {}),
          ...(excludeSolventsFromSimpleEFactor !== undefined
            ? { excludeSolventsFromSimpleEFactor }
            : {}),
          ...(conditions ? { conditions } : {}),
          ...(catalystProfile ? { catalystProfile } : {}),
        });
        greenReportMarkdown = formatGreenChemistryReportMarkdown(greenMetrics);
      }

      return boundedJSON({
        ok: true,
        tool: "compute_stoichiometry_and_green_metrics",
        ...(weighingSheet ? { weighingSheet, weighingSheetMarkdown } : {}),
        ...(solventAssessment ? { solventAssessment } : {}),
        ...(greenMetrics ? { greenMetrics, greenReportMarkdown } : {}),
      });
    } catch (cause) {
      throw normalizeEngineError(cause, "化学计量称量或绿色化学指标计算失败");
    }
  }

  if (call.tool === "evaluate_electro_and_photocatalysis") {
    knownKeys(call.arguments, [
      "polarizationPoints",
      "equilibriumPotentialVvsRHE",
      "reactionType",
      "solutionResistanceOhmCm2",
      "irCompensationFraction",
      "kineticCurrentRangeMaPerCm2",
      "minWindowPoints",
      "electronsTransferred",
      "productMol",
      "productMmol",
      "totalChargeCoulombs",
      "chronoamperometryPoints",
      "cdlPoints",
      "geometricAreaCm2",
      "specificCsMfPerCm2",
      "nyquistPoints",
      "maxIterations",
      "tolerance",
      "wavelengthNm",
      "irradianceMwPerCm2",
      "illuminatedAreaCm2",
      "irradiationTimeSec",
      "electronsPerMolecule",
      "absorbedFraction",
      "label",
      "actionSpectrumMeasurements",
      "measurements",
      "absorptionSpectrum",
      "catalystName",
      "reactionName",
      "includeSvg",
    ]);

    const [
      {
        HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
        OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
        analyzeElectrocatalysisPolarization,
        computeCdlAndEcsa,
        computeFaradaicEfficiency,
        fitRandlesNyquistImpedance,
      },
      { buildActionSpectrumAnalysis, computeApparentQuantumYield },
    ] = await Promise.all([
      import("../../shared/scientific-engines/electrocatalysisMetrics"),
      import("../../shared/scientific-engines/photocatalysisAqy"),
    ]);
    context.signal.throwIfAborted();

    const hasPolarization = call.arguments.polarizationPoints !== undefined;
    const hasFaradaic =
      call.arguments.totalChargeCoulombs !== undefined ||
      call.arguments.chronoamperometryPoints !== undefined;
    const hasCdl = call.arguments.cdlPoints !== undefined;
    const hasNyquist = call.arguments.nyquistPoints !== undefined;
    const hasSingleAqy = call.arguments.wavelengthNm !== undefined;
    const hasActionSpectrum =
      call.arguments.actionSpectrumMeasurements !== undefined ||
      call.arguments.measurements !== undefined;

    if (
      !hasPolarization &&
      !hasFaradaic &&
      !hasCdl &&
      !hasNyquist &&
      !hasSingleAqy &&
      !hasActionSpectrum
    ) {
      throw new Error(
        "evaluate_electro_and_photocatalysis 需至少提供极化曲线（polarizationPoints）、法拉第效率（totalChargeCoulombs 或 chronoamperometryPoints）、双电层电容（cdlPoints）、阻抗谱（nyquistPoints）、单波长表观量子产率（wavelengthNm 等）或作用光谱（actionSpectrumMeasurements）参数之一。",
      );
    }

    try {
      const electronsTransferred = parseOptionalFiniteNumberArg(
        call.arguments,
        "electronsTransferred",
        { min: 0, exclusiveMin: true },
      );
      const electronsPerMolecule = parseOptionalFiniteNumberArg(
        call.arguments,
        "electronsPerMolecule",
        { min: 0, exclusiveMin: true },
      );
      const productMol = parseOptionalFiniteNumberArg(
        call.arguments,
        "productMol",
        { min: 0 },
      );
      const productMmol = parseOptionalFiniteNumberArg(
        call.arguments,
        "productMmol",
        { min: 0 },
      );

      let polarization = undefined;
      if (hasPolarization) {
        if (
          !Array.isArray(call.arguments.polarizationPoints) ||
          call.arguments.polarizationPoints.length < 2
        ) {
          throw new Error(
            "polarizationPoints 须为包含至少 2 组 {potentialVvsRHE, currentDensityMaPerCm2} 的数组。",
          );
        }
        const reactionType = parseOptionalStringArg(
          call.arguments,
          "reactionType",
          24,
        )?.toUpperCase();
        let eqPotential = parseOptionalFiniteNumberArg(
          call.arguments,
          "equilibriumPotentialVvsRHE",
        );
        if (eqPotential === undefined) {
          if (reactionType === "OER") {
            eqPotential = OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
          } else if (reactionType === "HER") {
            eqPotential = HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
          } else {
            throw new Error(
              '极化曲线分析需提供平衡电位 equilibriumPotentialVvsRHE（例如 HER 为 0，OER 为 1.229 V vs RHE），或指定 reactionType 为 "OER" / "HER"。',
            );
          }
        }
        const solutionResistanceOhmCm2 = parseOptionalFiniteNumberArg(
          call.arguments,
          "solutionResistanceOhmCm2",
          { min: 0 },
        );
        const irCompensationFraction = parseOptionalFiniteNumberArg(
          call.arguments,
          "irCompensationFraction",
          { min: 0, max: 1 },
        );
        const minWindowPoints = parseOptionalFiniteNumberArg(
          call.arguments,
          "minWindowPoints",
          { min: 2, max: 500 },
        );
        let kineticCurrentRangeMaPerCm2: readonly [number, number] | undefined;
        if (call.arguments.kineticCurrentRangeMaPerCm2 !== undefined) {
          const kr = parseFiniteNumberArrayArg(
            call.arguments.kineticCurrentRangeMaPerCm2,
            "kineticCurrentRangeMaPerCm2",
            2,
            2,
          );
          kineticCurrentRangeMaPerCm2 = [kr[0]!, kr[1]!];
        }

        const pts = call.arguments.polarizationPoints.map((raw, idx) => {
          const rec = assertPlainObjectRecord(
            raw,
            `polarizationPoints[${idx}]`,
          );
          const potentialVvsRHE = parseOptionalFiniteNumberArg(
            rec,
            "potentialVvsRHE",
          );
          const currentDensityMaPerCm2 = parseOptionalFiniteNumberArg(
            rec,
            "currentDensityMaPerCm2",
          );
          if (
            potentialVvsRHE === undefined ||
            currentDensityMaPerCm2 === undefined
          ) {
            throw new Error(
              `polarizationPoints[${idx}] 须包含有限数值 potentialVvsRHE 与 currentDensityMaPerCm2。`,
            );
          }
          return { potentialVvsRHE, currentDensityMaPerCm2 };
        });

        polarization = analyzeElectrocatalysisPolarization({
          points: pts,
          equilibriumPotentialVvsRHE: eqPotential,
          ...(solutionResistanceOhmCm2 !== undefined
            ? { solutionResistanceOhmCm2 }
            : {}),
          ...(irCompensationFraction !== undefined
            ? { irCompensationFraction }
            : {}),
          ...(kineticCurrentRangeMaPerCm2
            ? { kineticCurrentRangeMaPerCm2 }
            : {}),
          ...(minWindowPoints !== undefined
            ? { minWindowPoints: Math.round(minWindowPoints) }
            : {}),
        });
      }

      let faradaicEfficiency = undefined;
      if (hasFaradaic) {
        const nElec = electronsTransferred ?? electronsPerMolecule;
        if (nElec === undefined) {
          throw new Error(
            "法拉第效率计算需提供转移电子数 electronsTransferred（或 electronsPerMolecule）。",
          );
        }
        if (productMol === undefined && productMmol === undefined) {
          throw new Error(
            "法拉第效率计算需提供产物定量摩尔量 productMmol 或 productMol。",
          );
        }
        const totalChargeCoulombs = parseOptionalFiniteNumberArg(
          call.arguments,
          "totalChargeCoulombs",
          { min: 0, exclusiveMin: true },
        );
        let chronoPoints:
          | Array<{ readonly timeSec: number; readonly currentMa: number }>
          | undefined;
        if (call.arguments.chronoamperometryPoints !== undefined) {
          if (
            !Array.isArray(call.arguments.chronoamperometryPoints) ||
            call.arguments.chronoamperometryPoints.length < 2
          ) {
            throw new Error(
              "chronoamperometryPoints 须为包含至少 2 组 {timeSec, currentMa} 的数组。",
            );
          }
          chronoPoints = call.arguments.chronoamperometryPoints.map(
            (raw, idx) => {
              const rec = assertPlainObjectRecord(
                raw,
                `chronoamperometryPoints[${idx}]`,
              );
              const timeSec = parseOptionalFiniteNumberArg(rec, "timeSec");
              const currentMa = parseOptionalFiniteNumberArg(rec, "currentMa");
              if (timeSec === undefined || currentMa === undefined) {
                throw new Error(
                  `chronoamperometryPoints[${idx}] 须包含有限数值 timeSec 与 currentMa。`,
                );
              }
              return { timeSec, currentMa };
            },
          );
        }

        faradaicEfficiency = computeFaradaicEfficiency({
          electronsTransferred: nElec,
          ...(productMol !== undefined ? { productMol } : {}),
          ...(productMmol !== undefined ? { productMmol } : {}),
          ...(totalChargeCoulombs !== undefined ? { totalChargeCoulombs } : {}),
          ...(chronoPoints ? { chronoamperometryPoints: chronoPoints } : {}),
        });
      }

      let cdlAndEcsa = undefined;
      if (hasCdl) {
        if (
          !Array.isArray(call.arguments.cdlPoints) ||
          call.arguments.cdlPoints.length < 2
        ) {
          throw new Error(
            "cdlPoints 须为包含至少 2 组不同扫速电容电流密度的数组。",
          );
        }
        const geometricAreaCm2 = parseOptionalFiniteNumberArg(
          call.arguments,
          "geometricAreaCm2",
          { min: 0, exclusiveMin: true },
        );
        const specificCsMfPerCm2 = parseOptionalFiniteNumberArg(
          call.arguments,
          "specificCsMfPerCm2",
          { min: 0, exclusiveMin: true },
        );
        const parsedCdlPts: CdlScanRatePoint[] = call.arguments.cdlPoints.map(
          (raw, idx) => {
            const rec = assertPlainObjectRecord(raw, `cdlPoints[${idx}]`);
            return rec as unknown as CdlScanRatePoint;
          },
        );
        cdlAndEcsa = computeCdlAndEcsa({
          points: parsedCdlPts,
          ...(geometricAreaCm2 !== undefined ? { geometricAreaCm2 } : {}),
          ...(specificCsMfPerCm2 !== undefined ? { specificCsMfPerCm2 } : {}),
        });
      }

      let nyquistFit = undefined;
      if (hasNyquist) {
        if (
          !Array.isArray(call.arguments.nyquistPoints) ||
          call.arguments.nyquistPoints.length < 3
        ) {
          throw new Error(
            "nyquistPoints 须为包含至少 3 组 {frequencyHz, zRealOhm, zImagNegOhm} 的阻抗谱数组。",
          );
        }
        const maxIterations = parseOptionalFiniteNumberArg(
          call.arguments,
          "maxIterations",
          { min: 1, max: 2000 },
        );
        const tolerance = parseOptionalFiniteNumberArg(
          call.arguments,
          "tolerance",
          { min: 0, exclusiveMin: true },
        );
        const parsedNyquistPts = call.arguments.nyquistPoints.map(
          (raw, idx) => {
            const rec = assertPlainObjectRecord(raw, `nyquistPoints[${idx}]`);
            const frequencyHz = parseOptionalFiniteNumberArg(
              rec,
              "frequencyHz",
              { min: 0, exclusiveMin: true },
            );
            const zRealOhm = parseOptionalFiniteNumberArg(rec, "zRealOhm");
            const zImagNegOhm = parseOptionalFiniteNumberArg(
              rec,
              "zImagNegOhm",
            );
            if (
              frequencyHz === undefined ||
              zRealOhm === undefined ||
              zImagNegOhm === undefined
            ) {
              throw new Error(
                `nyquistPoints[${idx}] 须包含有限数值 frequencyHz (> 0)、zRealOhm 与 zImagNegOhm。`,
              );
            }
            return { frequencyHz, zRealOhm, zImagNegOhm };
          },
        );
        nyquistFit = fitRandlesNyquistImpedance({
          points: parsedNyquistPts,
          ...(maxIterations !== undefined
            ? { maxIterations: Math.round(maxIterations) }
            : {}),
          ...(tolerance !== undefined ? { tolerance } : {}),
        });
      }

      const illuminatedAreaCm2 = parseOptionalFiniteNumberArg(
        call.arguments,
        "illuminatedAreaCm2",
        { min: 0, exclusiveMin: true },
      );
      const irradiationTimeSec = parseOptionalFiniteNumberArg(
        call.arguments,
        "irradiationTimeSec",
        { min: 0, exclusiveMin: true },
      );

      let apparentQuantumYield = undefined;
      if (hasSingleAqy) {
        const wavelengthNm = parseOptionalFiniteNumberArg(
          call.arguments,
          "wavelengthNm",
          { min: 200, max: 1200 },
        )!;
        const irradianceMwPerCm2 = parseOptionalFiniteNumberArg(
          call.arguments,
          "irradianceMwPerCm2",
          { min: 0, exclusiveMin: true },
        );
        const resolvedProductMmol =
          productMmol ?? (productMol !== undefined ? productMol * 1000 : undefined);
        const nuE = electronsPerMolecule ?? electronsTransferred;
        const absorbedFraction = parseOptionalFiniteNumberArg(
          call.arguments,
          "absorbedFraction",
          { min: 0, max: 1, exclusiveMin: true },
        );
        const label = parseOptionalStringArg(call.arguments, "label", 160);

        if (
          irradianceMwPerCm2 === undefined ||
          illuminatedAreaCm2 === undefined ||
          irradiationTimeSec === undefined ||
          resolvedProductMmol === undefined ||
          nuE === undefined
        ) {
          throw new Error(
            "计算单波长表观量子产率（AQY）需完整提供 wavelengthNm、irradianceMwPerCm2、illuminatedAreaCm2、irradiationTimeSec、productMmol 与 electronsPerMolecule。",
          );
        }

        apparentQuantumYield = computeApparentQuantumYield({
          wavelengthNm,
          irradianceMwPerCm2,
          illuminatedAreaCm2,
          irradiationTimeSec,
          productMmol: resolvedProductMmol,
          electronsPerMolecule: nuE,
          ...(absorbedFraction !== undefined ? { absorbedFraction } : {}),
          ...(label ? { label } : {}),
        });
      }

      let actionSpectrum = undefined;
      if (hasActionSpectrum) {
        const rawMeasList =
          call.arguments.actionSpectrumMeasurements ??
          call.arguments.measurements;
        if (!Array.isArray(rawMeasList) || rawMeasList.length === 0) {
          throw new Error(
            "actionSpectrumMeasurements 参数须为非空多波长测量数组。",
          );
        }
        const nuE = electronsPerMolecule ?? electronsTransferred;
        const parsedMeasurements = rawMeasList.map((raw, idx) => {
          const rec = assertPlainObjectRecord(
            raw,
            `actionSpectrumMeasurements[${idx}]`,
          );
          return rec as unknown as Parameters<
            typeof buildActionSpectrumAnalysis
          >[0]["measurements"][number];
        });
        let parsedAbsorption:
          | Array<{
              readonly wavelengthNm: number;
              readonly absorbanceNormalized: number;
            }>
          | undefined;
        if (call.arguments.absorptionSpectrum !== undefined) {
          if (!Array.isArray(call.arguments.absorptionSpectrum)) {
            throw new Error("absorptionSpectrum 参数须为紫外-可见吸收谱数组。");
          }
          parsedAbsorption = call.arguments.absorptionSpectrum.map(
            (raw, idx) => {
              const rec = assertPlainObjectRecord(
                raw,
                `absorptionSpectrum[${idx}]`,
              );
              const wl = parseOptionalFiniteNumberArg(rec, "wavelengthNm", {
                min: 180,
                max: 2500,
              });
              const absVal = parseOptionalFiniteNumberArg(
                rec,
                "absorbanceNormalized",
                { min: 0 },
              );
              if (wl === undefined || absVal === undefined) {
                throw new Error(
                  `absorptionSpectrum[${idx}] 须包含有限数值 wavelengthNm 与 absorbanceNormalized。`,
                );
              }
              return { wavelengthNm: wl, absorbanceNormalized: absVal };
            },
          );
        }

        const catalystName = parseOptionalStringArg(
          call.arguments,
          "catalystName",
          160,
        );
        const reactionName = parseOptionalStringArg(
          call.arguments,
          "reactionName",
          200,
        );
        const includeSvg = parseOptionalBooleanArg(
          call.arguments,
          "includeSvg",
          true,
        );

        const fullAction = buildActionSpectrumAnalysis({
          measurements: parsedMeasurements,
          ...(illuminatedAreaCm2 !== undefined ? { illuminatedAreaCm2 } : {}),
          ...(irradiationTimeSec !== undefined ? { irradiationTimeSec } : {}),
          ...(nuE !== undefined ? { electronsPerMolecule: nuE } : {}),
          ...(parsedAbsorption ? { absorptionSpectrum: parsedAbsorption } : {}),
          ...(catalystName ? { catalystName } : {}),
          ...(reactionName ? { reactionName } : {}),
        });
        if (includeSvg) {
          actionSpectrum = fullAction;
        } else {
          const { svg: _svg, ...withoutSvg } = fullAction;
          actionSpectrum = withoutSvg;
        }
      }

      return boundedJSON({
        ok: true,
        tool: "evaluate_electro_and_photocatalysis",
        ...(polarization ? { polarization } : {}),
        ...(faradaicEfficiency ? { faradaicEfficiency } : {}),
        ...(cdlAndEcsa ? { cdlAndEcsa } : {}),
        ...(nyquistFit ? { nyquistFit } : {}),
        ...(apparentQuantumYield ? { apparentQuantumYield } : {}),
        ...(actionSpectrum ? { actionSpectrum } : {}),
      });
    } catch (cause) {
      throw normalizeEngineError(cause, "电催化或光催化量子产率计算失败");
    }
  }

  if (call.tool === "audit_literature_conflicts_and_si") {
    knownKeys(call.arguments, [
      "text",
      "paperId",
      "paperIds",
      "papers",
      "manuscriptSnippets",
      "checkDoubleBlindTerms",
      "hrmsMaxPpmTolerance",
      "robustZThreshold",
      "minYieldAbsDeviationPercent",
      "minTemperatureAbsDeviationC",
    ]);

    const hrmsMaxPpmTolerance = parseOptionalFiniteNumberArg(
      call.arguments,
      "hrmsMaxPpmTolerance",
      { min: 0, exclusiveMin: true },
    );
    const robustZThreshold = parseOptionalFiniteNumberArg(
      call.arguments,
      "robustZThreshold",
      { min: 0, exclusiveMin: true },
    );
    const minYieldAbsDeviationPercent = parseOptionalFiniteNumberArg(
      call.arguments,
      "minYieldAbsDeviationPercent",
      { min: 0 },
    );
    const minTemperatureAbsDeviationC = parseOptionalFiniteNumberArg(
      call.arguments,
      "minTemperatureAbsDeviationC",
      { min: 0 },
    );
    const manuscriptSnippets = parseOptionalStringArrayArg(
      call.arguments,
      "manuscriptSnippets",
      100,
      30_000,
    );
    const checkDoubleBlindTerms = parseOptionalStringArrayArg(
      call.arguments,
      "checkDoubleBlindTerms",
      100,
      200,
    );

    const [
      { detectCrossPaperEvidenceConflicts },
      { auditPreSubmissionSiCompliance },
      { extractSpectralFingerprintsFromTexts },
      { extractReactionConditionsFromSources },
      { findLinkedLiteratureRecord, resolvePaperMetadata },
    ] = await Promise.all([
      import("../../shared/literature/crossPaperConflictDetector"),
      import("../../shared/literature/siSubmissionCompliance"),
      import("../../shared/literature/siSpectrumFingerprints"),
      import("../../shared/literature/designHandoff"),
      import("../lookup/paperLookupEngine"),
    ]);
    context.signal.throwIfAborted();

    const { segments, targetPapers, literatureRecords } =
      await collectProjectPapersAndSegmentsForAudit(
        call,
        context,
        currentProject,
        { includeProjectPapersWhenDirectTextPresent: false, maxPapers: 15 },
      );
    context.signal.throwIfAborted();

    const crossPaperInputs: CrossPaperEvidenceInput[] = [];
    const citedPapers: ComplianceCitedPaperInput[] = [];
    const fingerprintSources: Array<{
      sourceRef: string;
      paperId?: string;
      paperTitle: string;
      pageNumber?: number;
      text: string;
    }> = [];
    const conditionSources: Array<{
      sourceRef: string;
      paperTitle: string;
      doi?: string;
      paperId?: string;
      pageNumber?: number;
      texts: readonly string[];
    }> = [];

    if (call.arguments.papers !== undefined) {
      if (!Array.isArray(call.arguments.papers)) {
        throw new Error("工具参数 papers 须为文献证据数组。");
      }
      call.arguments.papers.slice(0, 60).forEach((rawPaper, idx) => {
        const rec = assertPlainObjectRecord(rawPaper, `papers[${idx}]`);
        const sourceRef =
          parseOptionalStringArg(rec, "sourceRef", 120) ?? `[#${idx + 1}]`;
        const title =
          parseOptionalStringArg(rec, "title", 400) ??
          `Literature #${idx + 1}`;
        const doi = parseOptionalStringArg(rec, "doi", 200);
        const year = parseOptionalFiniteNumberArg(rec, "year", {
          min: 1700,
          max: 2100,
        });
        const text = parseOptionalStringArg(rec, "text", 60_000) ?? "";
        const isRetracted = parseOptionalBooleanArg(rec, "isRetracted", false);
        const editorialAlertCount = parseOptionalFiniteNumberArg(
          rec,
          "editorialAlertCount",
          { min: 0 },
        );
        const authors =
          rec.authors !== undefined
            ? parseOptionalStringArrayArg(rec, "authors", 40, 120)
            : undefined;

        crossPaperInputs.push({
          sourceRef,
          title,
          ...(doi ? { doi } : {}),
          ...(year !== undefined ? { year: Math.round(year) } : {}),
          text,
          isRetracted,
        });
        citedPapers.push({
          title,
          ...(doi ? { doi } : {}),
          ...(year !== undefined ? { year: Math.round(year) } : {}),
          ...(authors ? { authors } : {}),
          isRetracted,
          ...(editorialAlertCount !== undefined
            ? { editorialAlertCount: Math.round(editorialAlertCount) }
            : {}),
        });
        if (text) {
          fingerprintSources.push({
            sourceRef,
            paperTitle: title,
            text,
          });
          conditionSources.push({
            sourceRef,
            paperTitle: title,
            ...(doi ? { doi } : {}),
            texts: [text],
          });
        }
      });
    }

    for (const paper of targetPapers) {
      const linked = findLinkedLiteratureRecord(paper, literatureRecords);
      const meta = resolvePaperMetadata(paper, literatureRecords);
      const paperSegments = segments.filter((s) => s.paperId === paper.id);
      const combinedPaperText = paperSegments.map((s) => s.text).join("\n");
      const isRetracted = /\bRETRACTED\b/i.test(meta.title);
      const sourceRef = `[${meta.title}]`;

      crossPaperInputs.push({
        sourceRef,
        title: meta.title,
        ...(meta.doi ? { doi: meta.doi } : {}),
        ...(meta.year !== undefined ? { year: meta.year } : {}),
        text: combinedPaperText,
        isRetracted,
      });
      citedPapers.push({
        title: meta.title,
        ...(meta.doi ? { doi: meta.doi } : {}),
        ...(meta.year !== undefined ? { year: meta.year } : {}),
        ...(meta.authors.length > 0 ? { authors: meta.authors } : {}),
        isRetracted,
      });
      if (linked && !meta.doi && linked.doi) {
        // Already merged by resolvePaperMetadata when available
      }
    }

    for (const seg of segments) {
      fingerprintSources.push({
        sourceRef: seg.sourceRef,
        paperId: seg.paperId,
        paperTitle: seg.paperTitle,
        pageNumber: seg.pageNumber,
        text: seg.text,
      });

      const nonEmptyLines = seg.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const taggedLines = nonEmptyLines.filter((l) =>
        /^\[[^\]]{1,48}\]\s+\S/.test(l),
      );
      if (!seg.paperId && taggedLines.length >= 2) {
        taggedLines.forEach((line, idx) => {
          const tag = /^(\[[^\]]{1,48}\])/.exec(line)?.[1] ?? `[#${idx + 1}]`;
          const body = line.slice(tag.length).trim();
          const isLineRetracted = /\bRETRACTED\b/i.test(line);
          crossPaperInputs.push({
            sourceRef: tag,
            title: `Literature ${tag}`,
            text: body,
            isRetracted: isLineRetracted,
          });
          if (isLineRetracted) {
            citedPapers.push({
              title: `Literature ${tag}`,
              isRetracted: true,
            });
          }
          conditionSources.push({
            sourceRef: tag,
            paperTitle: `Literature ${tag}`,
            texts: [body],
          });
        });
      } else {
        if (!seg.paperId && crossPaperInputs.length === 0) {
          crossPaperInputs.push({
            sourceRef: seg.sourceRef,
            title: seg.paperTitle,
            ...(seg.doi ? { doi: seg.doi } : {}),
            text: seg.text,
            isRetracted: /\bRETRACTED\b/i.test(seg.text),
          });
        }
        conditionSources.push({
          sourceRef: seg.sourceRef,
          paperTitle: seg.paperTitle,
          doi: seg.doi,
          paperId: seg.paperId,
          pageNumber: seg.pageNumber,
          texts: [seg.text],
        });
      }
    }

    const fingerprints =
      extractSpectralFingerprintsFromTexts(fingerprintSources);

    const conditions = extractReactionConditionsFromSources(
      conditionSources,
    ).map((row) => {
      if (row.yieldOrSelectivity) return row;
      const srcMatch = conditionSources.find(
        (s) => s.sourceRef === row.sourceRef,
      );
      const joined = srcMatch ? srcMatch.texts.join(" ") : "";
      const fallbackYield =
        /\b((?:yield|conversion)\s*[:=]\s*\d{1,3}(?:\.\d+)?\s*[%％])/i.exec(
          joined,
        )?.[1] ??
        /\b(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:[A-Za-z0-9-]+\s+){0,2}(?:yield|conversion))\b/i.exec(
          joined,
        )?.[1] ??
        /(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:产率|收率|转化率))/.exec(joined)?.[1];
      return fallbackYield
        ? { ...row, yieldOrSelectivity: fallbackYield.trim() }
        : row;
    });

    const conflictReport = detectCrossPaperEvidenceConflicts({
      papers: crossPaperInputs,
      conditions,
      options: {
        ...(robustZThreshold !== undefined ? { robustZThreshold } : {}),
        ...(minYieldAbsDeviationPercent !== undefined
          ? { minYieldAbsDeviationPercent }
          : {}),
        ...(minTemperatureAbsDeviationC !== undefined
          ? { minTemperatureAbsDeviationC }
          : {}),
      },
    });

    const complianceReport = auditPreSubmissionSiCompliance({
      fingerprints,
      citedPapers,
      ...(manuscriptSnippets ? { manuscriptSnippets } : {}),
      ...(hrmsMaxPpmTolerance !== undefined ? { hrmsMaxPpmTolerance } : {}),
      ...(checkDoubleBlindTerms ? { checkDoubleBlindTerms } : {}),
    });

    const hasInput =
      crossPaperInputs.length > 0 ||
      fingerprintSources.length > 0 ||
      citedPapers.length > 0 ||
      (manuscriptSnippets?.length ?? 0) > 0;

    return boundedJSON({
      ok: true,
      tool: "audit_literature_conflicts_and_si",
      hasInput,
      inspectedPaperIds: targetPapers.map((p) => p.id),
      extractedFingerprintCount: fingerprints.length,
      extractedConditionCount: conditions.length,
      fingerprints,
      reactionConditions: conditions,
      conflictReport,
      complianceReport,
      ...(!hasInput
        ? {
            message:
              "当前未传入文献或 SI 文本，且当前项目尚未缓存本地论文文本；已按零幻觉准则返回空白基线审计回执。",
          }
        : {}),
    });
  }

  if (call.tool === "export_fair_rocrate_provenance") {
    knownKeys(call.arguments, [
      "topicQuery",
      "text",
      "paperId",
      "paperIds",
      "createdAtIso",
      "includeFullFiles",
    ]);

    const topicQuery =
      parseOptionalStringArg(call.arguments, "topicQuery", 300) ??
      currentProject.name;
    const createdAtIso =
      parseOptionalStringArg(call.arguments, "createdAtIso", 64) ??
      new Date().toISOString();
    const includeFullFiles = parseOptionalBooleanArg(
      call.arguments,
      "includeFullFiles",
      true,
    );

    const [
      {
        FAIR_RO_CRATE_PATHS,
        buildFairRoCrateProvenanceBundle,
        verifyFairRoCrateBundleIntegrity,
      },
      { recognizeChemicalEntitiesInText, reconstructTablesFromPlainText },
      { extractSpectralFingerprintsFromTexts },
      { extractReactionConditionsFromSources },
      {
        diagnoseMeasuredVsLiteratureSota,
        extractLiteratureSotaPoints,
        extractMeasuredPointsFromUnifiedSnapshot,
      },
      { resolvePaperMetadata },
    ] = await Promise.all([
      import("../../shared/literature/fairRoCrateExporter"),
      import("../../shared/literature/pdfTableOcsr"),
      import("../../shared/literature/siSpectrumFingerprints"),
      import("../../shared/literature/designHandoff"),
      import("../../shared/literature/sotaBenchmarkDiagnosis"),
      import("../lookup/paperLookupEngine"),
    ]);
    context.signal.throwIfAborted();

    const { segments, targetPapers, literatureRecords } =
      await collectProjectPapersAndSegmentsForAudit(
        call,
        context,
        currentProject,
        { includeProjectPapersWhenDirectTextPresent: true, maxPapers: 20 },
      );
    context.signal.throwIfAborted();

    type FairCitation = Parameters<
      typeof buildFairRoCrateProvenanceBundle
    >[0]["citations"][number];
    type FairOptimalRun = NonNullable<
      Parameters<typeof buildFairRoCrateProvenanceBundle>[0]["optimalRuns"]
    >[number];

    const verifiedCitations: FairCitation[] = [];
    const seenCitationKeys = new Set<string>();
    const pushCitation = (cit: FairCitation): void => {
      const key = (cit.doi?.trim().toLowerCase() || cit.title.trim().toLowerCase());
      if (!key || seenCitationKeys.has(key)) return;
      seenCitationKeys.add(key);
      verifiedCitations.push(cit);
    };

    for (const paper of targetPapers) {
      const meta = resolvePaperMetadata(paper, literatureRecords);
      pushCitation({
        ...(meta.doi ? { doi: meta.doi } : {}),
        title: meta.title,
        authors: meta.authors,
        ...(meta.year !== undefined ? { year: meta.year } : {}),
        ...(meta.journal ? { journal: meta.journal } : {}),
        ...(meta.url ? { url: meta.url } : {}),
        isRetracted: /\bRETRACTED\b/i.test(meta.title),
      });
    }

    for (const rec of literatureRecords.slice(0, 30)) {
      pushCitation({
        ...(rec.doi ? { doi: rec.doi } : {}),
        title: rec.title,
        authors: rec.authors,
        ...(rec.year !== undefined ? { year: rec.year } : {}),
        ...(rec.journal ? { journal: rec.journal } : {}),
        ...(rec.url ? { url: rec.url } : {}),
        isOpenAccess: Boolean(rec.pdfPath || rec.pdfUrl || rec.pmcid || rec.arxivId),
      });
    }

    if (context.citations) {
      for (const cit of context.citations.slice(0, 30)) {
        const doiFromUrl = cit.url?.startsWith("https://doi.org/")
          ? cit.url.slice("https://doi.org/".length)
          : cit.paperId && /^10\.\d{4,9}\/\S+$/.test(cit.paperId)
            ? cit.paperId
            : undefined;
        pushCitation({
          ...(doiFromUrl ? { doi: doiFromUrl } : {}),
          title: cit.title,
          authors: [],
          ...(cit.year !== undefined ? { year: cit.year } : {}),
          ...(cit.url ? { url: cit.url } : {}),
        });
      }
    }

    const reconstructedTables: ReconstructedPdfTable[] = [];
    const chemicalMap = new Map<string, RecognizedChemicalEntity>();
    for (const seg of segments) {
      const tables = reconstructTablesFromPlainText({
        paperId: seg.paperId,
        paperTitle: seg.paperTitle,
        pageNumber: seg.pageNumber ?? 1,
        text: prepareTextForTableReconstruction(seg.text),
      });
      for (const tbl of tables) {
        reconstructedTables.push(tbl);
        for (const ent of tbl.recognizedChemicals) {
          const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
          if (!chemicalMap.has(key)) {
            chemicalMap.set(key, ent);
          }
        }
      }
      const entities = recognizeChemicalEntitiesInText(seg.text, seg.pageNumber);
      for (const ent of entities) {
        const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
        if (!chemicalMap.has(key)) {
          chemicalMap.set(key, ent);
        }
      }
    }
    const recognizedChemicals = [...chemicalMap.values()];

    const spectralFingerprints = extractSpectralFingerprintsFromTexts(
      segments.map((seg) => ({
        sourceRef: seg.sourceRef,
        paperId: seg.paperId,
        paperTitle: seg.paperTitle,
        pageNumber: seg.pageNumber,
        text: seg.text,
      })),
    );

    const reactionConditions = extractReactionConditionsFromSources(
      segments.map((seg) => ({
        sourceRef: seg.sourceRef,
        paperTitle: seg.paperTitle,
        doi: seg.doi,
        paperId: seg.paperId,
        pageNumber: seg.pageNumber,
        texts: [seg.text],
      })),
    );

    let snapshot: unknown;
    if (typeof context.api?.unifiedSkills?.loadProjectSnapshot === "function") {
      try {
        snapshot = await context.api.unifiedSkills.loadProjectSnapshot(
          context.projectID,
        );
      } catch {
        snapshot = undefined;
      }
    } else {
      try {
        const { unifiedDataClient } = await import("../../core/data");
        snapshot = await unifiedDataClient.loadProjectSnapshot(
          context.projectID,
        );
      } catch {
        snapshot = undefined;
      }
    }
    context.signal.throwIfAborted();

    const measuredPoints = snapshot
      ? extractMeasuredPointsFromUnifiedSnapshot(snapshot)
      : [];
    const literaturePoints = extractLiteratureSotaPoints(reactionConditions);

    const sotaBenchmark =
      literaturePoints.length > 0 || measuredPoints.length > 0
        ? diagnoseMeasuredVsLiteratureSota({
            topicTitle: topicQuery,
            literaturePoints,
            measuredPoints,
          })
        : undefined;

    const optimalRuns: FairOptimalRun[] = measuredPoints.map((pt) => {
      const parameters: Record<string, string | number | boolean> = {};
      if (pt.temperatureC !== undefined) {
        parameters.temperatureC = pt.temperatureC;
      }
      if (pt.timeHours !== undefined) {
        parameters.timeHours = pt.timeHours;
      }
      if (pt.solvent) {
        parameters.solvent = pt.solvent;
      }
      if (pt.catalyst) {
        parameters.catalyst = pt.catalyst;
      }
      return {
        runId: pt.runId,
        method: pt.source === "design" ? "DoE" : "BO",
        label: pt.label,
        ...(Object.keys(parameters).length > 0 ? { parameters } : {}),
        yieldPercent: pt.yieldPercent,
        ...(pt.selectivityPercent !== undefined
          ? { selectivityPercent: pt.selectivityPercent }
          : {}),
      };
    });

    const bundle = buildFairRoCrateProvenanceBundle({
      projectId: currentProject.id,
      projectName: currentProject.name,
      createdAtIso,
      topicQuery,
      citations: verifiedCitations,
      reconstructedTables,
      recognizedChemicals,
      spectralFingerprints,
      reactionConditions,
      ...(sotaBenchmark ? { sotaBenchmark } : {}),
      optimalRuns,
    });

    const integrity = verifyFairRoCrateBundleIntegrity(bundle);

    return boundedJSON({
      ok: true,
      tool: "export_fair_rocrate_provenance",
      standardProfile: "W3C RO-Crate 1.1",
      conformsTo: "https://w3id.org/ro/crate/1.1",
      projectId: bundle.projectId,
      projectName: bundle.projectName,
      topicQuery: bundle.topicQuery,
      createdAtIso: bundle.createdAtIso,
      rootMerkleSha256: bundle.rootMerkleSha256,
      manifestSha256: bundle.manifestSha256,
      integrity,
      summary: {
        citationCount: verifiedCitations.length,
        reconstructedTableCount: reconstructedTables.length,
        recognizedChemicalCount: recognizedChemicals.length,
        spectralFingerprintCount: spectralFingerprints.length,
        reactionConditionCount: reactionConditions.length,
        optimalRunCount: optimalRuns.length,
        archiveEntryCount: bundle.entries.length,
        sha256SumsPath: FAIR_RO_CRATE_PATHS.sha256Sums,
        roCrateMetadataPath: FAIR_RO_CRATE_PATHS.roCrateMetadata,
      },
      entries: bundle.entries.map((entry) => ({
        path: entry.path,
        encodingFormat: entry.encodingFormat,
        byteLength: entry.byteLength,
        sha256: entry.sha256,
      })),
      sha256SumsText: bundle.sha256SumsText,
      roCrateMetadataJsonLd: bundle.roCrateMetadataJsonLd,
      auditSummaryMarkdown: bundle.auditSummaryMarkdown,
      ...(includeFullFiles ? { files: bundle.files } : {}),
    });
  }

  if (call.tool === "run_scientific_suite_engine") {
    knownKeys(call.arguments, [
      "action",
      "domain",
      "query",
      "engineId",
      "functionName",
      "args",
      "useDefaultPreset",
      "pipelineId",
      "pipelineInput",
      "exportFormat",
      "includeSvg",
    ]);

    const rawAction =
      typeof call.arguments.action === "string" && call.arguments.action.trim()
        ? call.arguments.action.trim().toLowerCase()
        : call.arguments.pipelineId !== undefined
          ? "pipeline"
          : call.arguments.engineId !== undefined
            ? "compute"
            : "list";
    const domain =
      typeof call.arguments.domain === "string" && call.arguments.domain.trim()
        ? call.arguments.domain.trim()
        : undefined;
    const query =
      typeof call.arguments.query === "string" && call.arguments.query.trim()
        ? call.arguments.query.trim()
        : undefined;
    const includeSvg = call.arguments.includeSvg === true;
    const exportFormat =
      typeof call.arguments.exportFormat === "string" && call.arguments.exportFormat.trim()
        ? call.arguments.exportFormat.trim().toLowerCase()
        : undefined;

    const [
      {
        SCIENTIFIC_ENGINE_DOMAINS,
        findScientificEngine,
        invokeScientificSuiteEngine,
        listScientificEngines,
      },
      { getPresetForEngine },
    ] = await Promise.all([
      import("../../shared/scientific-engines/scientificEngineCatalog"),
      import("../../shared/scientific-engines/presets/allEnginePresets"),
    ]);
    context.signal.throwIfAborted();

    const buildFormattedReport = async (source: Parameters<
      typeof import("../../shared/scientific-engines/scientificReportExporter").formatEngineRunMarkdownReport
    >[0]) => {
      if (!exportFormat) return undefined;
      const exporter = await import("../../shared/scientific-engines/scientificReportExporter");
      if (exportFormat === "markdown" || exportFormat === "md") {
        return exporter.formatEngineRunMarkdownReport(source);
      }
      if (exportFormat === "latex" || exportFormat === "tex") {
        return exporter.formatEngineRunLatexAppendix(source);
      }
      if (exportFormat === "csv") {
        return exporter.formatEngineRunCsvSummary(source);
      }
      throw new Error(`不支持的 exportFormat "${exportFormat}"，可选值为 markdown | latex | csv。`);
    };

    if (rawAction === "list") {
      const matched = listScientificEngines({ domain, query });
      return boundedJSON({
        ok: true,
        tool: "run_scientific_suite_engine",
        action: "list",
        totalCatalogEngines: 128,
        matchedCount: matched.length,
        domains: SCIENTIFIC_ENGINE_DOMAINS,
        engines: matched.slice(0, 48).map((e) => ({
          id: e.id,
          domain: e.domain,
          titleZh: e.titleZh,
          defaultFunction: e.defaultFunction,
          exportedFunctions: e.exportedFunctions,
          summaryZh: e.summaryZh,
        })),
      });
    }

    if (rawAction === "recommend") {
      const { recommendScientificEngines } = await import(
        "../../shared/scientific-engines/nlEngineRecommender"
      );
      context.signal.throwIfAborted();
      const q = query ?? argumentString(call, "query", 400);
      const recommendations = recommendScientificEngines(q, {
        limit: 8,
        ...(domain ? { domain: domain as never } : {}),
      });
      return boundedJSON({
        ok: true,
        tool: "run_scientific_suite_engine",
        action: "recommend",
        query: q,
        recommendations,
      });
    }

    if (rawAction === "describe") {
      const engineId = argumentString(call, "engineId", 120);
      const entry = findScientificEngine(engineId);
      if (!entry) {
        throw new Error(`未找到科学计算引擎 "${engineId}"，请先使用 action="list" 或 "recommend" 检索。`);
      }
      const preset = getPresetForEngine(entry.id);
      return boundedJSON({
        ok: true,
        tool: "run_scientific_suite_engine",
        action: "describe",
        engine: {
          id: entry.id,
          domain: entry.domain,
          titleZh: entry.titleZh,
          titleEn: entry.titleEn,
          summaryZh: entry.summaryZh,
          defaultFunction: entry.defaultFunction,
          exportedFunctions: entry.exportedFunctions,
          ...(preset
            ? {
                defaultPresetLabelZh: preset.labelZh,
                parameterHints: preset.parameterHints,
                sampleArgs: preset.args,
              }
            : {}),
        },
      });
    }

    if (rawAction === "pipeline") {
      const { CURATED_SCIENTIFIC_PIPELINES, runCuratedScientificPipeline } = await import(
        "../../shared/scientific-engines/scientificPipelineRunner"
      );
      context.signal.throwIfAborted();
      const pipelineId =
        typeof call.arguments.pipelineId === "string" && call.arguments.pipelineId.trim()
          ? call.arguments.pipelineId.trim()
          : undefined;
      if (!pipelineId) {
        return boundedJSON({
          ok: true,
          tool: "run_scientific_suite_engine",
          action: "pipeline",
          availablePipelines: CURATED_SCIENTIFIC_PIPELINES.map((p) => ({
            id: p.id,
            titleZh: p.titleZh,
            domains: p.domains,
            stepCount: p.steps.length,
            descriptionZh: p.descriptionZh,
          })),
        });
      }
      const overrideInput =
        call.arguments.pipelineInput &&
        typeof call.arguments.pipelineInput === "object" &&
        !Array.isArray(call.arguments.pipelineInput)
          ? (call.arguments.pipelineInput as Record<string, unknown>)
          : undefined;
      const runResult = await runCuratedScientificPipeline(pipelineId, overrideInput);
      const formattedReport = await buildFormattedReport(runResult);
      context.signal.throwIfAborted();
      return boundedJSON({
        ok: true,
        tool: "run_scientific_suite_engine",
        action: "pipeline",
        pipelineId: runResult.pipelineId,
        titleZh: runResult.titleZh,
        provenanceHash: runResult.provenanceHash,
        steps: runResult.steps.map((s) => ({
          stepId: s.stepId,
          labelZh: s.labelZh,
          engineId: s.engineId,
          functionName: s.functionName,
          result: s.result,
          hasSvgPreview: Boolean(s.svgPreview),
        })),
        ...(formattedReport ? { formattedReport } : {}),
      });
    }

    if (rawAction !== "compute") {
      throw new Error(
        `不支持的 action "${rawAction}"，可选值为 list | recommend | describe | compute | pipeline。`,
      );
    }

    const engineId = argumentString(call, "engineId", 120);
    const functionName =
      typeof call.arguments.functionName === "string" && call.arguments.functionName.trim()
        ? call.arguments.functionName.trim()
        : undefined;
    const effectiveArgs =
      call.arguments.args !== undefined
        ? call.arguments.args
        : call.arguments.useDefaultPreset === true
          ? getPresetForEngine(engineId)?.args
          : undefined;

    try {
      const response = await invokeScientificSuiteEngine({
        engineId,
        ...(functionName ? { functionName } : {}),
        args: effectiveArgs,
      });
      const formattedReport = await buildFormattedReport({
        response,
        args: effectiveArgs,
      });
      context.signal.throwIfAborted();
      return boundedJSON({
        ok: true,
        tool: "run_scientific_suite_engine",
        action: "compute",
        engineId: response.engineId,
        domain: response.domain,
        titleZh: response.titleZh,
        functionName: response.functionName,
        result: response.result,
        hasSvgPreview: Boolean(response.svgPreview),
        ...(formattedReport ? { formattedReport } : {}),
        ...(includeSvg && response.svgPreview ? { svgPreview: response.svgPreview } : {}),
      });
    } catch (cause) {
      throw normalizeEngineError(cause, `科学计算引擎 ${engineId} 执行失败`);
    }
  }

  if (call.tool === "synthesize_literature_corpus") {
    knownKeys(call.arguments, [
      "documents",
      "text",
      "paperId",
      "rawBibliography",
      "format",
      "journalStyle",
      "textEncoding",
      "upgradePreprints",
    ]);

    const rawBibliography =
      typeof call.arguments.rawBibliography === "string" && call.arguments.rawBibliography.trim()
        ? call.arguments.rawBibliography
        : undefined;

    if (rawBibliography) {
      const { cleanAndNormalizeBibliography } = await import(
        "../../shared/literature/citationBibCleanupPipeline"
      );
      context.signal.throwIfAborted();
      const formatArg =
        call.arguments.format === "bibtex" ||
        call.arguments.format === "ris" ||
        call.arguments.format === "auto"
          ? call.arguments.format
          : "auto";
      const journalStyle =
        call.arguments.journalStyle === "iso4_abbrev" ||
        call.arguments.journalStyle === "expanded_full" ||
        call.arguments.journalStyle === "preserve"
          ? call.arguments.journalStyle
          : "iso4_abbrev";
      const textEncoding =
        call.arguments.textEncoding === "unicode" ||
        call.arguments.textEncoding === "bibtex_latex" ||
        call.arguments.textEncoding === "preserve"
          ? call.arguments.textEncoding
          : "unicode";
      const upgradePreprints = call.arguments.upgradePreprints !== false;

      const cleaned = cleanAndNormalizeBibliography({
        rawText: rawBibliography,
        format: formatArg,
        journalStyle,
        textEncoding,
        upgradePreprints,
      });
      return boundedJSON({
        ok: true,
        tool: "synthesize_literature_corpus",
        mode: "bibliography_cleanup",
        detectedFormat: cleaned.detectedFormat,
        stats: cleaned.stats,
        changeLog: cleaned.changeLog,
        cleanedText: cleaned.cleanedText,
        markdownDiffReport: cleaned.markdownDiffReport,
      });
    }

    const { synthesizeLiteratureCorpusDossier } = await import(
      "../../shared/literature/literatureCorpusSynthesizer"
    );
    context.signal.throwIfAborted();

    const explicitDocs = Array.isArray(call.arguments.documents)
      ? call.arguments.documents
          .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === "object"))
          .slice(0, 30)
          .map((d, idx) => ({
            docId: typeof d.docId === "string" && d.docId.trim() ? d.docId.trim() : `doc-${idx + 1}`,
            title:
              typeof d.title === "string" && d.title.trim()
                ? d.title.trim()
                : `Document ${idx + 1}`,
            ...(typeof d.journal === "string" && d.journal.trim() ? { journal: d.journal.trim() } : {}),
            ...(typeof d.year === "number" && Number.isFinite(d.year) ? { year: d.year } : {}),
            text: typeof d.text === "string" ? d.text : "",
          }))
      : [];

    let corpusDocs = explicitDocs;
    if (corpusDocs.length === 0) {
      const { segments, targetPapers } = await collectProjectPapersAndSegmentsForAudit(
        call,
        context,
        currentProject,
        { includeProjectPapersWhenDirectTextPresent: false, maxPapers: 12 },
      );
      if (targetPapers.length > 0) {
        corpusDocs = targetPapers.map((p) => ({
          docId: p.id,
          title: p.title,
          text: segments
            .filter((s) => s.paperId === p.id)
            .map((s) => s.text)
            .join("\n\n"),
        }));
      } else if (segments.length > 0) {
        corpusDocs = segments.map((seg, idx) => ({
          docId: `seg-${idx + 1}`,
          title: seg.paperTitle || `Passage ${idx + 1}`,
          text: seg.text,
        }));
      }
    }

    const dossier = synthesizeLiteratureCorpusDossier(corpusDocs);
    return boundedJSON({
      ok: true,
      tool: "synthesize_literature_corpus",
      mode: "corpus_dossier",
      documentCount: dossier.documentCount,
      casInventory: dossier.casInventory,
      acronymCollisions: dossier.acronymCollisions,
      acronymGlossaryCount: dossier.acronymGlossary.length,
      venueDistribution: dossier.venueDistribution,
      grantAgencyBreakdown: dossier.grantAgencyBreakdown,
      reproducibilitySummary: dossier.reproducibilitySummary,
      citationIntentSummary: dossier.citationIntentSummary,
      markdownReport: dossier.markdownReport,
    });
  }

  throw new Error(`未知的科学计算或文献审计开放工具：${call.tool}`);
}
