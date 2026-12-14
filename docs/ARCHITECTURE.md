# illuminate 架构

沿用 Electron 主进程、受限 preload 和 React 工作区。对话（`新对话`）是默认入口，左侧导航与技能代码全面升级为 **`SkillRegistry` + `SkillRuntime` 驱动的三级统一 Skill 架构**（`src/core/skills/` + `src/skills/{explore,data,experiment-subskills}/`），包含 **项目**、可折叠一级分组 **探索**（`Experiment`、`Literature`、`Draw`、`Model`）、可折叠一级分组 **数据**（`Preview`、`Data`、`Spectrum`、`Structure`、`Wavefunction`）及直达工具 **终端**；所有非主对话工作区右侧统一挂载可收折、可拖动调整宽度的 AI 助手侧栏（`<WorkspaceAIDock />`）。默认独立应用 profile 为 `%APPDATA%/illuminate`，项目级统一科学数据图谱持久化于 `%APPDATA%/illuminate/UnifiedExperiments/<projectId>.v2.json`（参见 [统一 Skill 架构指南](UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) 与 [开发日志](../DEVELOPMENT_LOG.md)）。

## 对话和结果工作区

- 主对话与右侧助手共用 `useResearchConversations`。明确的消息命令和输入类型先交给对应处理器。未明确指定的任务由 `planConversation` 调用已配置模型选择注册技能。路由建议本身不授予写入权限。
- `useChatFiles` 负责拖入、附件选择和临时状态。识别器结合扩展名、表头和用户意图区分普通数据与 HPLC 峰表。数据、原始附件和生成的图稿进入原有项目存储，消息记录保存文档标识和结果摘要。
- `openChatResult` 传递项目、会话和文档标识。打开专业界面后自动打开原会话，编辑器通过 `liveAnalysis` 复用现有处理接口。等待模型时文件或参数已变更的请求不能写回另一个编辑器。
- `studySearch` 检索、合并 DOI 与题录并按研究问题排序。模型只能评估已检索条目，摘要与结论按来源关联。下载由用户选择触发，接入已有 Literature 队列。
- `studyRounds` 保留样品编号、指标、复测值与候选表。实测值经校验才进入本地优化器，模型按计算回执解释结果。单独的可行性小试、推测值及空白对照不进入条件寻优。
- 用 `npm run test:dialog:desktop` 检查拖入、改图、选择论文、跨轮回填、光谱处理、HPLC 图表和重启恢复。模型、文献和下载接口在该回归测试内替换为固定响应。

## 二级模块化工作区与开放技能架构

前端模块按 `src/renderer/modules/registry.ts` 组织为六个一级目录与对应的二级子模块：

- **`项目`（`modules/projects/`）**：`workspace`（独立项目工作区，含默认工作区与用户项目）与 `create`（创建项目并可立即关联本地磁盘文件夹）。`electron/project-file-store.ts` 将项目 ID 到本地文件夹的映射原子持久化至 `project-local-folders.v1.json`，经 `realpath` 目录边界校验防止路径越界，向前端文件浏览器、终端默认 `cwd` 与 AI 文件工具透明暴露本地目录。
- **`探索`（`modules/explore/`）**：`research`（`Research` `/research`）、`draw`（`Draw` `/draw`）、`model`（`Model` `/model`），顶部均配备 `<WorkspaceProjectBar />` 以在工作区内即时切换或新建所属项目（保留 `modules/explore/literature/` 重导出垫片以向后兼容旧导入路径）。
- **`数据`（`modules/data/`）**：`data-analysis`（`Data` `/data`）、`spectrum`（`Spectrum` `/spectrum`）、`structure`（`Structure` `/structure`，兼容 `/molecule` 别名）、`wavefunction`（`Wavefunction` `/wavefunction`）、`hplc`（`HPLC` `/hplc`），统一包裹 `<WorkspaceProjectBar />`。
- **`Literature`（`modules/literature/`、`src/renderer/literature/`、`electron/paper-search-adapter.ts`、`electron/literature-store.ts`）**：全新学术文献检索、全文获取与文献管理一级平台（`/literature`），包含 `Search`、`Full Text`、`Metrics`、`Citations`、`Downloads`、`Zotero` 六大子模块与专属 `Literature Settings`。主进程通过进程外 `shell: false` + 临时 JSON 参数文件受控调用用户本机安装的 `PaperSearch` CLI（`AGPL-3.0-only` 进程边界严格隔离，不嵌入或捆绑分发外部源码），复用 DeepSeek 做零幻觉检索规划与真实结果后验 DOI 校验，并原生补全 NCBI PMC / Springer Nature 开放获取 Supporting Information（SI）探测与下载。详见 [Literature & PaperSearch 指南](LITERATURE_PAPERSEARCH.md)。
- **`Preview`（`modules/preview/`）**：紧邻 `Literature` 的一级阅读与知识分析模块（`/preview`），100% 完整承接原 Literature 全部已有能力：`reader`（`PdfReader` 阅读器、高亮批注、书签、收藏、带批注导出、拖放导入及 **正文 PDF ↔ 补充材料 SI PDF 一键切换顶栏**）、`folders`（文献文件夹创建/管理与 `<PreviewFolderHeader />` 多项目关联）、`knowledge-network`（跨单文件夹或多文件夹勾选 `1..N` 篇文献构建联合概念知识图谱与引用脉络网络）、DOCX/离线 OCR 技能及右侧论文 AI 导读与问答。底层沿用 `library.json`（`v1`/`v2`）与 `"library"` 工作区标识，经 SHA-256 内容哈希、DOI 与关联 ID 实现 `Open in Preview` 零重复下载与零重复入库。
- **`终端`（`modules/terminal/console/`）**：一级直达工作区（`/terminal`），顶栏提供 `PowerShell` | `CMD` | `SSH` 快速切换并自动继承当前项目关联的本地目录作为 `cwd`；`electron/terminal-sessions.ts` 维护滚动输出缓冲与串行执行队列，使 AI 工具 `terminal_run_command` 在活动 xterm 会话中实时流式执行并回传退出码与清洗后的文本回执。
- **右侧可伸缩 AI 助手与开放自然语言接口（`modules/shared/WorkspaceAIDock.tsx`、`research/openSkillCatalog.ts`）**：所有功能工作区右侧均挂载 `<WorkspaceAIDock />`（支持 `300px–660px` 指针拖拽缩放与 `38px` 侧边栏收起，PDF 阅读时提供 `AI 对话` 与 `论文导读与笔记` 双模式切换）。`conversationSkills.ts` 与 `OPEN_SKILL_TOOLS` 开放跨模块工具权限，`新对话` 与右侧 AI 栏均可直接用自然语言或 `/命令` 跨模块调用项目、探索、数据、知识网络与终端工具。

## Reaction Research

- `src/shared/reaction/` 保存 TypeScript Schema、试剂和条件模型、组合/投料计算、UPLC 计量、优化与智能体契约。
- `electron/reaction-store.ts` 复用原子写入，在 profile 内每个项目保存一个版本化 JSON 快照。版本比较和串行提交防止并发覆盖。备份恢复以新项目为单位。
- `electron/reaction-ipc.ts` 通过主窗口 sender 校验、固定操作和参数 Schema 调用领域逻辑。数据导入来自用户选择的文件，导出使用系统保存对话框。
- `src/renderer/reaction/` 组织工作流、文件解析和科学图表。通用图表、谱图寻峰、文本表格和工作簿代码沿用上游实现。
- 智能体调用既有模型 Provider 及加密凭据。结构化响应接受项目范围、候选键以及文献页码和原句验证。人工审核与实验批次状态由程序维护。
- 安装版和免安装版共用当前用户的 illuminate 资料目录。更新后可继续读取已有项目、PDF 高亮和导入文件。

## HPLC 分析（v1.5+）

HPLC 的领域逻辑放在 `src/shared/hplc/`，不依赖 Electron 或 React，主进程、桌面界面和本地网页预览共用同一份计算。

- `chemstation.ts`、`analysis.ts`、`statistics.ts`、`statistics-template.ts` 负责报告解析结果的峰匹配、外标 / 内标定量、产率与转化率，以及内置多层表头统计表。保留时间窗口随保留时间按比例放宽，批次缺少实验组时由样品编号前缀自动推断分组。
- `photoreaction-presets.ts` 保存经原始资料核验的二苯甲酮光还原预设：三个化合物、反应参数和 2024（5 点）、2025（6 点）两套外标曲线。它同时提供保留时间签名检测和对内嵌曲线的补全（斜率和截距相差不超过 1e-3 时补上范围与校准点）。`electron/hplc-store.ts` 在导入完成后调用它，并把套用记录写进批次审计。
- `pdf-statistics.ts` 是单 PDF 统计引擎：从 `HplcBatch` 只读计算每份报告的峰面积占比、理论塔板数 $N$、分离度 $R_s$、保留时间偏差、物料衡算、组内 / 全批 Z 分数和中文诊断，并重构高斯色谱图，输出 CSV 与 Markdown。它不修改批次。界面在 `HplcPdfAnalysis.tsx` 和 `HplcReview.tsx` 中使用它。
- `curve-assistant.ts` 是自然语言曲线的共享契约：`datasetFromHplcBatch` / `datasetFromTrendInput` 把批次或 Excel 工作簿统一成数据集，`buildHplcDatasetDigest` 生成不超过 8 KB 的数值摘要，`validateAndNormalizeCurvePlan` 校验并规范化模型返回的图表方案，`resolveHplcCurve` 由真实数据计算坐标、组均值与标准差、散点拟合和 $R^2$。`parseLocalHplcCurveQuery` 与 `buildLocalHplcCommentary` 是离线回退。模型只负责选择图表方案和撰写说明，不产生任何数据点。
- `src/renderer/hplc/hplcAIClient.ts` 在桌面端通过 `window.illuminate.ai` 发起 JSON 模式请求，在网页预览中走 Vite 本地桥 `/__illuminate-local/hplc/ai-*`（仅限本机来源，不回传密钥），任一环节失败都回退到本地解析并给出原因。`/hplc` 对话技能的 `hplcTools.ts` 复用同一套函数。
- 归档导入由 `electron/hplc-archive.ts` 调用随包 7-Zip 完成，经文件数、单文件和总大小限制；桌面端与对话输入框共用 `src/renderer/hplc/dropFiles.ts` 的拖放读取。

## 平台加固（v1.5+）

- **内容安全策略**。`index.html` 的 CSP 限制脚本、对象和 base 来源（`object-src 'none'`、`base-uri 'self'`），同时保留 pdf.js、Tesseract、Reactio Draw 与 Vite 开发模式所需的 worker、wasm 和本机连接。PDF 解析使用的 pdfjs-dist 6 已不含 eval 字体路径。
- **进程生命周期**。`WavefunctionEngineService`、`AtomicModelingService` 和 `DocumentOcrService` 提供 `dispose()` / `cancelAll()`，在应用 `before-quit` 时终止子进程和 OCR worker。渲染进程销毁或崩溃时，对应的 OCR、建模和波函数任务一并中止。
- **文件与窗口**。`atomic-file.ts` 在 Windows 上对被杀毒软件等短暂占用的 `rename` 重试；`pdf:export` 在覆盖前确认目标是普通文件。窗口背景和原生标题栏随浅色 / 深色主题同步。缺少可选的 Multiwfn 或 Bader 时，波函数引擎返回中文说明，而不是原始路径错误。
- **渲染进程容错**。`WorkspaceErrorBoundary` 按工作区位置包裹每个工作区，单个模块出错时提供 **重试当前工作区** 和 **返回对话**，不影响进行中的 SSH 会话和对话。网页预览中没有桌面桥时，Wavefunction 等工作区安全降级。`useWorkspaceHistory` 记录论文编号并把前进 / 后退历史限制在 100 条。
- **AI 服务**。DeepSeek 默认 `deepseek-chat`（`https://api.deepseek.com/v1`）；`deepseek-reasoner` 不发送 `response_format`，必要时自动提高输出上限；服务端返回与 `response_format` 相关的 400 / 422 时去掉该参数重试一次。保险库没有密钥时，主进程可读取 `DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 环境变量。

## 测试

`npm test` 运行 Vitest。`electron/` 下的测试覆盖主进程服务，其中 `terminal-profiles`（SSH 连接配置与 TOFU 指纹）、`terminal-files`（SFTP 路径、Windows 保留设备名）和 `document-ocr`（输入校验、页数上限、取消）使用替身依赖，不启动真实 SSH 或 OCR 引擎。`src/renderer/` 下的测试用 `@xmldom/xmldom` 适配器代替 Chromium DOM，例如 `research/docx.test.ts` 在内存中构造 DOCX。

## 数据沿革与发布

### 对话研究技能与开放工具注册表

`conversationSkills.ts` 与 `modules/registry.ts` 统一注册 `/project`、`/research`、`/literature`、`/preview`、`/draw`、`/model`、`/data`、`/spectrum`、`/structure`（兼容 `/molecule`）、`/wavefunction`、`/hplc`、`/terminal` 等技能命令、工具范围与目标工作区；`知识网络` 作为 `Preview` 目录下的非技能二级模块通过自然语言引用与概念工具访问。纯导航命令由应用本地执行；`OPEN_SKILL_TOOLS` 与 `openSkillCatalog.ts` 允许模型在自然语言对话中按需串联任意已注册模块工具（包括 `papersearch_search`、`papersearch_verify_doi`、`papersearch_fulltext_snippets`、`papersearch_metrics`、`papersearch_citations`、`papersearch_download`、`open_paper_in_preview`），同时拦截未注册的幻觉工具名。`skillAnalysisTools.ts` 与 `terminalTools.ts` 分别调用本地分子、体数据、反应计算引擎及实时 ConPTY/SSH 终端会话。

`researchSkill.ts` 定义 `/research` 的触发规则与运行记录。`runResearchSkill.ts` 使用已有模型通道分别调用六个角色，每个阶段公布进度、查询或计算回执、验证后的分析摘要及其证据 ID。基于反应项目的候选排序复用项目优化引擎。结果回写到原对话，独立 Research 工作台显示对话中已持久化的运行记录。工作台和对话共用停止与中断恢复机制。

项目快照使用 schema 版本 1 和单调递增的提交版本。项目编辑和试剂空间编辑保留各自的历史快照。批次保留创建时的投料输入、审核与执行记录。独立标准曲线和定量结果以 ID 关联，重复定量保留所有版本。优化记录固定候选筛选来源、观测 ID、目标权重和审核结论。历史与原始文本合计受 32 MB 项目快照上限约束。

数据使用 TypeScript 确定性计算。现有谱图寻峰、梯形积分、工作簿读取和图表导出在前端复用。GP 使用 Matérn 5/2 核、固定核尺度和 Cholesky 分解，每轮最多拟合最近 128 组有效条件。多个指标先按观测范围归一化，再按用户权重排序，Pareto 前沿基于实测结果生成。

构建脚本遵循原 Electron 锁文件。科学二进制资源仅从已校验的上游归档恢复，Windows 版可在运行时缺失时启动并报告相关能力不可用。

## 窗口布局与材质

启动页（`新对话`）集中呈现开放自然语言输入框。左侧边栏顶部为品牌标志与 **新对话（`Ctrl+N`）**，主导航按 **项目、探索、数据、Literature、Preview、终端** 六个一级目录组织（前五项为可自由展开/收起的二级下拉目录，`Literature` 与 `Preview` 紧邻排列，`终端` 单击直达），下方保留最近对话与设置入口。所有非主对话工作区右侧常驻可收折（`Ctrl+\`）、左缘可拖动缩放的 `<WorkspaceAIDock />`。对话与项目上下文的布局参考 Codex。[Codex 应用介绍](https://openai.com/index/introducing-the-codex-app/)

侧栏与工作区采用有间距的独立区域。玻璃材质集中在悬浮导航、工作区工具栏、反应项目与步骤控件、对话来源及输入栏。论文、表格、图表和实验记录使用清晰的实底。紧凑窗口默认收折导航，用户可通过顶栏按钮展开。浅色、深色和减少透明度偏好共用同一布局。[Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)

Windows 顶栏通过 Electron Window Controls Overlay 保留原生窗口按钮。顶栏的应用菜单复用已有菜单，应用拖动区域和操作按钮分别布局。[Electron 窗口顶栏](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)

界面中的 `BrandMark` 和 Windows 图标共用 `src/renderer/components/brandArtwork.ts` 的四翼矢量路径与渐变色。安装依赖后，运行 `pwsh -File scripts/build-icons.ps1` 生成窗口及网页使用的 `public/brand/illuminate.png` 和程序、安装包使用的 `build/illuminate.ico`。启动动效可在「设置 → 资料库与关于」重播。
