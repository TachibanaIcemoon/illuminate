# illuminate V1 架构

沿用 Electron 主进程、受限 preload 和 React 工作区。对话是默认入口。技能目录和输入框共享同一套指令，原科研工作区通过技能打开。默认独立应用 profile 为 `%APPDATA%/illuminate`。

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

### 对话研究技能

`conversationSkills.ts` 注册命令、工具范围、资料类型和目标工作区。输入框与技能页用同一注册表。纯导航命令由应用本地执行。带问题的技能用同一表限定提示和运行时工具权限。`skillAnalysisTools.ts` 调用已有分子、体数据和反应计算引擎。交互编辑和人工审核使用原工作区。

`researchSkill.ts` 定义 `/research` 的触发规则与运行记录。`runResearchSkill.ts` 使用已有模型通道分别调用六个角色，每个阶段公布进度、查询或计算回执、验证后的分析摘要及其证据 ID。基于反应项目的候选排序复用项目优化引擎。结果回写到原对话，独立 Research 工作台显示对话中已持久化的运行记录。工作台和对话共用停止与中断恢复机制。

项目快照使用 schema 版本 1 和单调递增的提交版本。项目编辑和试剂空间编辑保留各自的历史快照。批次保留创建时的投料输入、审核与执行记录。独立标准曲线和定量结果以 ID 关联，重复定量保留所有版本。优化记录固定候选筛选来源、观测 ID、目标权重和审核结论。历史与原始文本合计受 32 MB 项目快照上限约束。

数据使用 TypeScript 确定性计算。现有谱图寻峰、梯形积分、工作簿读取和图表导出在前端复用。GP 使用 Matérn 5/2 核、固定核尺度和 Cholesky 分解，每轮最多拟合最近 128 组有效条件。多个指标先按观测范围归一化，再按用户权重排序，Pareto 前沿基于实测结果生成。

构建脚本遵循原 Electron 锁文件。科学二进制资源仅从已校验的上游归档恢复，Windows 版可在运行时缺失时启动并报告相关能力不可用。

## 窗口布局与材质

启动页集中呈现一个输入框。侧栏放置新对话、技能、研究记录、项目和会话历史。项目、来源和权限选项收在输入框的资料控件里。对话与项目上下文的布局参考 Codex。[Codex 应用介绍](https://openai.com/index/introducing-the-codex-app/)

侧栏与工作区采用有间距的独立区域。玻璃材质集中在悬浮导航、工作区工具栏、反应项目与步骤控件、对话来源及输入栏。论文、表格、图表和实验记录使用清晰的实底。紧凑窗口默认收折导航，用户可通过顶栏按钮展开。浅色、深色和减少透明度偏好共用同一布局。[Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)

Windows 顶栏通过 Electron Window Controls Overlay 保留原生窗口按钮。顶栏的应用菜单复用已有菜单，应用拖动区域和操作按钮分别布局。[Electron 窗口顶栏](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)

应用界面和窗口使用 `public/brand/illuminate.png`。运行 `pwsh -File scripts/build-icons.ps1` 可从 `assets/branding/logo.png` 重建标志和 Windows 图标。脚本裁出上方图案并为角部加透明蒙版。Windows 打包从生成的 `build/illuminate.ico` 取图标，包括程序与安装包。
