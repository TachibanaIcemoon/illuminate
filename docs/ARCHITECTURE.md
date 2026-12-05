# illuminate V1 架构

沿用 Electron 主进程、受限 preload 和 React 工作区。对话是默认入口。技能目录和输入框共享同一套指令，原科研工作区通过技能打开。默认独立应用 profile 为 `%APPDATA%/illuminate`。

## Reaction Research

- `src/shared/reaction/` 保存 TypeScript Schema、试剂和条件模型、组合/投料计算、UPLC 计量、优化与智能体契约。
- `electron/reaction-store.ts` 复用原子写入，在 profile 内每个项目保存一个版本化 JSON 快照。版本比较和串行提交防止并发覆盖。备份恢复以新项目为单位。
- `electron/reaction-ipc.ts` 通过主窗口 sender 校验、固定操作和参数 Schema 调用领域逻辑。数据导入来自用户选择的文件，导出使用系统保存对话框。
- `src/renderer/reaction/` 组织工作流、文件解析和科学图表。通用图表、谱图寻峰、文本表格和工作簿代码沿用上游实现。
- 智能体调用既有模型 Provider 及加密凭据。结构化响应接受项目范围、候选键以及文献页码和原句验证。人工审核与实验批次状态由程序维护。
- 安装版和免安装版共用当前用户的 illuminate 资料目录。更新后可继续读取已有项目、PDF 高亮和导入文件。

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
