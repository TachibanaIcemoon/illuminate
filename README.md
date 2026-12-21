# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

[下载 Windows 安装版与免安装版](https://github.com/TachibanaIcemoon/illuminate/releases) · [使用说明](docs/USER_GUIDE.md) · [任务中心与项目记忆](docs/research-desk.md) · [更新日志](CHANGELOG.md)

**v0.31.1-alpha** 在「确认首轮条件」按[各组分的作用与用量](docs/releases/0.31.1-alpha.md)设计筛选，不再把共同使用的组分误当成互斥候选。

**v0.31.0-alpha** 新增独立的 [Deep Research 深度调研](docs/releases/0.31.0-alpha.md)。在工具箱打开「深度调研」，或在对话使用 `/deepresearch 你的问题` 选择资料范围。普通检索与六角色调研沿用原入口。

**v0.29.0-alpha** 通过「设置 → 工具扩展」连接本地 MCP 服务。在项目中启用工具后，可以从对话调用或在设置中试运行。输入 `/mcp` 查看列表，输入 `/run analysis.py` 运行工作文件夹中的脚本。参阅[工具扩展说明](docs/EXTENSIONS.md)。

**v0.28.0-alpha** 把编程、办公、资料整理和科研工作接到同一任务中心。试试“先读 README，再运行测试，最后修复失败项”，或者“分别总结 a.md 和 b.md，最后对比差异”。可以调整角色与输入依赖。详见[任务计划及权限](docs/HARNESS.md)。

**v0.27.0-alpha** 支持按项目接续讨论。在新对话输入「接续上次对话」，点对话顶部的用量数字查看来源与压缩记录。详见[上下文与项目记忆](docs/research-desk.md#记忆与上下文)。

illuminate 是面向化学和材料研究的 Windows 桌面平台。在对话中提出课题，查看按相关性整理的文献、初版方案与候选条件。可以直接拖入表格、谱图和结构文件，或在原对话里回填实测值、比较结果和规划下一轮。

## 查看 Agent 运行记录

打开「任务中心 → 运行记录」，或在全局搜索中输入 `>运行记录`。在项目内查看模型与工具调用、审批和中断状态。如需提交问题，选择「导出脱敏轨迹」。详见[运行内核与测试](docs/AGENT_RUNTIME.md)。

## 从项目工作台开始

点击项目名查看目标、任务、实验、文献和记忆。工作标签可排序、固定和切换。在全局搜索框输入 `>` 选择命令。任务中心的「工作流」提供检索、对照、色谱复核和调研模板。定时触发依赖桌面程序运行。

在工具箱点「新建工具」，可选择本地公式、动力学拟合、条件矩阵、数值笔记本或描述统计。也可说“创建一个密度工具，输入质量和体积，公式是质量/体积”。普通自建指令仍可调用原有技能和任务中心。详见[新版使用说明](docs/releases/0.25.0-alpha.md)。

## 常用工具与自建工具

在工具箱点图标左上角的星标，或说“收藏图形计算器”。新对话首页显示常用工具，工具箱的「常用」页支持拖动排序。

点「新建工具」，或直接说“创建一个叫「文献速查」的工具，每次输入主题，检索 20 篇带 DOI 的论文”。草稿中的 `{{主题}}` 是每次运行要填写的字段。保存后在对话中输入“用「文献速查」锂电池”即可核对指令。也可将自己的提问保存为工具。模板默认仅当前项目可见，可在编辑时改为本机所有项目共享。

## 持续研究任务

从对话框下方选择 Agent 或持续执行。发送目标后可以确认步骤、文献数量、检索词、运行时长和模型预算。任务被中断时，重新启动后可确认续做。任务卡直接显示进度和未满足的目标。参阅[运行与验收说明](docs/HARNESS.md)。

## 图形计算器

在对话里试试「解 x²−5x+6=0，并标出根」或「在同一张图画 y=a sin(x)+b 和 y=cos(x)，给 a、b 加滑块」。点击结果卡打开可编辑的计算页，再用右侧助手修改一条曲线。也可以从「工具箱 → 图形计算器」直接输入。

支持计算历史、多函数绘图、方程组、微积分、常见数理方程、矩阵和线性拟合。Windows 发行包带有 Python 数学运行环境。可从选定的数据表、已核对的论文对照行和已定量的 HPLC 结果带入数值。见[图形计算器使用说明](docs/USER_GUIDE.md#图形计算器)。

## 文献工作台

- **只查论文**　在新对话里说「帮我查找近五年关于界面电荷转移的综述」。可继续按年份筛选，按需下载有权获取的全文。
- **整理和阅读**　从首页「文献库」进入工作台。支持题录导出、主题匹配、标签、选段提问、双语阅读和原文摘录。
- **比较和核对**　勾选论文后做联合阅读，或提取实验条件、计算参数。点原句查看 PDF，核对后生成 Excel 对照表或导出 Markdown。

本地筛选、原文查找和摘录不调用模型。使用模型前请核对文献范围与服务商，检查费用和数据提交权限。详见[文献工作台使用说明](docs/USER_GUIDE.md#文献工作台)。

## 研究项目续做

打开项目查看研究进展和实验时间线，或直接问“上次做到哪里了？”“为什么推荐 R2-01？”。文献条件可以带入待确认草案。实测值按样品编号核对后再参与比较，阶段报告提供来源和导出预览。见[研究项目续做与结果追溯](docs/USER_GUIDE.md#研究项目续做与结果追溯)。

## 从对话开始

可以直接输入「列出 HPLC 批次」「提取 实验记录.docx 的正文」「计算当前轨迹的 RMSD 和回转半径」「用多智能体调研色谱方法」。也可以用「打开三维建模」进入相应工作区。依赖指定文件的任务请先绑定资料或提供项目内相对路径。

对话、科研调研与实验工作流使用同一张 LangGraph.js 状态图。模型仍由本机的 AI 设置选择。详见[调度说明与测试方法](docs/AGENT_RUNTIME.md)。

1. 从「设置 → AI 模型」配置服务并测试连接。按 Ctrl+N 发起一个课题，写清反应体系、目标产物和允许的条件范围。
2. 打开回复里的结果卡片。右侧自动接续原会话，继续说“把横轴换成时间，加上回归线”或“比较这几组中产率最高的一组”。用「完整工具」展开专业参数。
3. 在同一对话汇总各轮结果，导出报告。按 Ctrl+K 查找对话、项目、论文和工具，设置里的「使用教程」提供带步骤的练习。

**语音输入**　在对话输入框长按空格或麦克风说话，松开转写。短按空格照常打字。按 Esc 取消。文字先进入草稿。在「设置 → 快捷键 → 语音输入」中可自定义按键，切换 SenseVoice 本地听写、Windows 本机听写与 DeepSeek 云端听写。仅选择云端听写时会把当次录音发送到 DeepSeek 官方语音接口，按音频时长计费。

**项目和最近**　从侧栏并列标签切换项目与最近对话。点右侧「新建分区」，把项目或对话拖入分区，也能在行末菜单选择「移入分区」。分区仅改变导航归类。选择「移动到项目」才会改变会话所属项目，引用的文件和分析结果留在原项目中。

**实验设计**　在对话里说“我想探究……”，或从「设计实验」开始。先看按相关性排序的文献，在草案中修改反应物、催化剂、范围与组数。点「确认条件，生成矩阵」，按编号提交实测值或关联 HPLC 定量结果。确认分析后可继续选点，或「结束并汇总」并打开「进一步分析」。见[练习步骤](docs/USER_GUIDE.md#练习一轮条件筛选)。

**学校订阅**　在「设置 → WebVPN」选择学校并通过网页认证。点击论文标题，在原站手动下载。

模型会处理提问、与任务有关的数据摘要或文档片段。请只提交获准向所选模型服务发送的资料。计算和文件解析由应用中的相应工具完成。文献需要核对原文，实验方案与优化推荐均须人工审核。

## 工具与工作区

在对话框下方选择工作文件夹。可以直接说“查找数据目录里的 CSV 文件，把清单保存到结果/文件清单.md”。助手会在写入本地文件前展示变更，确认后才保存。详见[本地文件夹使用说明](docs/USER_GUIDE.md#在工作文件夹中操作)。

点击「搜索」或按 Ctrl+K 查找对话、项目和工具。点击「工具箱」打开启动台，直接点图标或输入名称筛选。鼠标悬停时点图标右上角的下箭头可打开子页面。拖动图标可以改变顺序，触屏可长按后拖动。点击「整理」可用方向键移动，选择「完成」保存。按 Ctrl+\ 打开或收起 AI 助手。

- **项目（`/project`）**：包含 **默认工作区**、用户自定义独立项目工作区与 **创建项目**。支持挂载本机磁盘文件夹、实时浏览预览文件并按 `projectId` 隔离或共享全流程科学实验数据。
- **探索类工具**
  1. **`Experiment`（`/experiment`）**：多智能体实验研究总控平台，展开 7 个三级功能页：**Overview**、**Research Workflow**（按需智能拆解、结构化 JSON 总线、HITL 人工审核关卡与失败无损重试）、**Agent Management**、**Design**（`/design` 首轮全因子/部分因子/Plackett-Burman/LHS/Sobol 实验设计、配液计量与 SOP）、**Separate**（`/separate` SMILES 极性解析、净室像素级 TLC $R_f$ 识别与拖拽校准、带不确定度的洗脱剂推荐与硅胶柱层析梯度规划）、**Optimization**（`/optimization` 混合变量 ARD-GP、`EI`/`TS`/`q-EHVI`/`UCB`/`Active Learning` 多目标 Pareto 寻优及独立子进程 `EDBO+` / `Atlas` 适配器）与 **Research History**（审计谱系与 `v1 -> v2` 历史数据一键无损迁移）。其中 `/design`、`/separate`、`/optimization` 既可独立调用，也可由 `Experiment` 总控通过结构化 JSON 自动编排。
2. **`Literature`（`/literature`）** 联网查文献。默认 12 篇，可以直接指定篇数。支持 DOI 核验、公开原文片段、引文追踪与 RIS 导出。
  3. **`Draw`（`/draw`）**：Reactio Draw 离线二维化学结构与反应式绘制，支持 ChemDraw CDX / CDXML 导入导出与空格 3D 预览。
  4. **`Model`（`/model`）**：三维原子、分子与晶体结构建模。
- **数据类工具**
  1. **`Preview`（`/preview`）**：完整承接本地 **PDF 阅读器**（高亮批注、书签、收藏、带批注导出及 **正文 PDF ↔ 补充材料 SI 一键切换**）、**收藏文献**、**文献文件夹管理** 及跨文件夹 **知识网络**。
  2. **`Data`（`/data`）**：通用科学数据统计、拟合与可视化。
  3. **`Spectrum`（`/spectrum`）**：统一光谱与色谱定量分析平台（已 100% 无损整合原 `HPLC` 模块，旧 `/hplc` 路由自动隐藏重定向至 `/spectrum/hplc`），展开 8 个三级功能页：**Overview**、**HPLC Analysis**（完整保留 RAR/ZIP/PDF/Excel 批量解析、2024/2025 光还原核验预设、多层表头统计表、单 PDF 统计与 DeepSeek 趋势图）、**Data Import**（OpenReadout 兼容 8 类厂商格式识别转换）、**Chromatogram**（MOCCA2 兼容 AsLS/SNIP 基线校正与 Savitzky-Golay 寻峰）、**Peak Integration**（二维 UV-DAD 余弦谱图峰纯度、Gaussian/EMG 重叠峰解卷积与手动积分边界微调）、**Calibration**（内外标加权校准）、**Batch Analysis**（批量定量与 Z-score 离群质控）与 **Reports**，定量结果一键推送至 `Optimization` 直接读取。
  4. **`Structure`（`/structure`）**　查看三维分子轨迹（LAMMPS / DCD / XYZ 等），按 ID 追踪原子，设置标注、配色、原子对截断与周期复制。支持右侧对话调图、集体变量分析及带标注的 PNG 和坐标 CSV 导出，兼容 `/molecule`。
  5. **`Wavefunction`（`/wavefunction`）**：三维电子波函数、等值面与 Multiwfn / Bader 体数据积分。
- **终端（`/terminal`）**：单击直达，支持 **PowerShell**、**CMD** 与 **SSH / SFTP** 快速切换及右侧 AI 实时命令执行。

## Download

首次使用请从 [Windows 测试版](https://github.com/TachibanaIcemoon/illuminate/releases) 下载。发现新版本后，点击侧栏底部的蓝色「更新」，选择「下载更新」，保存工作后再点「重启并更新」。也可以在「设置 → 软件更新」切换渠道和手动检查。


Windows x64 用户可在 [GitHub Releases](https://github.com/TachibanaIcemoon/illuminate/releases) 选择一个已发布的版本，在该版本的 Assets 中下载软件。

- **Windows Installer**　运行以 `illuminate-Setup-` 开头的 EXE。
- **Windows Portable**　完整解压以 `illuminate-Portable-` 开头的 ZIP，打开其中的 `illuminate.exe`。

两种发行包均随附 Electron 与科学计算运行时，用户数据默认保存在 `%APPDATA%\illuminate`。在 **设置 → AI 模型** 中可配置 DeepSeek（默认 `deepseek-chat`）或其他兼容服务商，API Key 经操作系统级加密存储。

## 从源码运行与打包

需要 Windows 10/11 x64、Node.js `24.x` 和 `npm`：

```powershell
git clone https://github.com/TachibanaIcemoon/illuminate.git
cd illuminate
npm ci
npm run speech:restore
npm start
```

本地听写模型按 [清单](resources/speech-models/manifest.json) 下载并校验。开发时如只使用其他听写引擎，可跳过 `speech:restore`。Windows 打包会自动恢复并核验模型。已有官方归档时可用 `npm run speech:restore -- 路径/模型.tar.bz2`。

- `npm run dev`：启动热重载桌面开发环境。
- 用 `npm test` 运行 Vitest 单元与集成测试。
- 用 `npm run test:dialog:desktop` 在临时资料目录验证对话流程。测试使用固定的模型和外部服务响应，实际运行数据计算及桌面交互。
- 构建后用 `npm run test:desktop:reading-room` 运行工作台桌面测试。它创建九篇合成 PDF，模拟模型响应，实际读写临时资料库，回读题录、Excel 和 Markdown 文件并核对来源跳转。`npm run test:desktop:reading-http` 用回环地址检查消息内容、限流后的续做和请求取消。`npm run test:desktop:reading-scale` 使用 1,200 条合成题录测试列表、选择范围与界面缩放。
- 完成 `npm run build` 后，可单独运行 `npm run test:desktop:sections` 检查侧栏分区和辅助功能，运行 `npm run test:desktop:study` 检查实验设计、色谱回填、优化及阶段报告。
- `npm run test:desktop:continuity` 用合成项目、PDF 和 HPLC 文件验证续做、引用、修订、两轮比较和报告导出。运行 `npm run test:desktop:recovery` 可验证两个 Electron 进程间的断点恢复。运行 `npm run test:desktop:literature-fixture` 可用合成论文与补充材料验证检索、下载队列和阅读器去重。请先构建当前源码。
- Windows 上可用 `npm run test:desktop:campus` 验证登录隔离、访问受限时的提示、批量队列与项目存储。此测试使用 PowerShell 7 和仅本机可达的临时 HTTPS 站点，无需真实账号。
- `npm run test:desktop:account` 使用离线模拟门户验证 WebVPN 会话、手动保存与退出。
- 用 `npm run test:workspace:desktop` 验证选择目录、检索、写入确认、冲突保护、只读、运行本地命令与右侧对话。仅系统选择器回执和模型答复使用样例。
- `npm run test:skills:desktop`：构建并运行统一 Skill 架构与四大实验模块实机 Electron 端到端验收。
- 用 `npm run test:reaction:desktop` 验证资料绑定、反应项目、六阶段研究记录和重启恢复。模型请求发送至本机测试服务，科研计算、导入导出和对话操作由应用实际执行。
- 用 `npm run dist:win` 构建本地测试版。在 `release/v<版本号>` 中可找到 NSIS 安装包、免安装 ZIP、`win-unpacked` 和 `SHA256SUMS.txt`。本地版本可包含实验室工作簿和本地文献题录，请勿直接公开分发。
- 在无私人数据的构建副本用 `npm run dist:win:public` 生成可分享的安装版和免安装版。用 `npm run verify:win:payloads` 校验双包、逐文件比对并实际启动和重启解出的程序。此命令不修改注册表，也不代替隔离系统上的安装卸载测试。
- 可在构建后用 `npm run test:desktop:study-upgrade -- --previous-asar <已校验的上版本地app.asar路径>` 测试新版读取 v0.20.0-alpha 的模拟课题。使用 `npm run test:desktop:reading-upgrade -- --previous-asar <已校验的本地app.asar路径>` 核对 v0.21.2-alpha 资料库、原 PDF、书签和笔记。仅使用自己信任的上版程序。
- 用 `node scripts/verify-windows-release.mjs --local` 在独立预览目录验证本地包。脚本核对校验值，分别解包并启动程序，检查对话入口、Python 和 HPLC 数据读取。不会执行系统安装和卸载。

完整环境配置（含可选 `EDBO+` / `Atlas` 独立 Python 虚拟环境）与许可证审计见 [统一 Skill 架构、许可证报告与 Windows 运行打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) 及 [开发日志](DEVELOPMENT_LOG.md)。

## 文档索引

- [统一 Skill 架构、许可证与 Windows 打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) · [开发日志](DEVELOPMENT_LOG.md)
- [使用说明](docs/USER_GUIDE.md) · [文献检索与 WebVPN 指南](docs/WEB_LITERATURE.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
