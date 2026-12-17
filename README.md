# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

[下载 Windows 安装版与免安装版](https://github.com/TachibanaIcemoon/illuminate/releases) · [使用说明](docs/USER_GUIDE.md) · [更新日志](CHANGELOG.md)

illuminate 是面向化学和材料研究的 Windows 桌面平台。在对话中提出课题，查看按相关性整理的文献、初版方案与候选条件。可以直接拖入表格、谱图和结构文件，或在原对话里回填实测值、比较结果和规划下一轮。

## 从对话开始

可以直接输入「列出 HPLC 批次」「提取 实验记录.docx 的正文」「计算当前轨迹的 RMSD 和回转半径」「用多智能体调研色谱方法」。也可以用「打开三维建模」进入相应工作区。依赖指定文件的任务请先绑定资料或提供项目内相对路径。

对话、科研调研与实验工作流使用同一张 LangGraph.js 状态图。模型仍由本机的 AI 设置选择。详见[调度说明与测试方法](docs/AGENT_RUNTIME.md)。

1. 从「设置 → AI 模型」配置服务并测试连接。按 Ctrl+N 发起一个课题，写清反应体系、目标产物和允许的条件范围。
2. 打开回复里的结果卡片。右侧自动接续原会话，继续说“把横轴换成时间，加上回归线”或“比较这几组中产率最高的一组”。用「完整工具」展开专业参数。
3. 在同一对话汇总各轮结果，导出报告。按 Ctrl+K 查找历史对话和工具，设置里的「使用教程」提供带步骤的练习。

**语音输入**　在对话输入框长按空格或麦克风说话，松开转写。短按空格照常打字。按 Esc 取消。文字先进入草稿。在「设置 → 快捷键 → 语音输入」中可自定义按键，切换 SenseVoice 本地听写、Windows 本机听写与 DeepSeek 云端听写。仅选择云端听写时会把当次录音发送到 DeepSeek 官方语音接口，按音频时长计费。

**项目和最近**　从侧栏并列标签切换项目与最近对话。点右侧「新建分区」，把项目或对话拖入分区，也能在行末菜单选择「移入分区」。分区仅改变导航归类。选择「移动到项目」才会改变会话所属项目，引用的文件和分析结果留在原项目中。

**实验设计**　在对话里说“我想探究……”，或从「设计实验」开始。先看按相关性排序的文献，在草案中修改反应物、催化剂、范围与组数。点「确认条件，生成矩阵」，按编号提交实测值或关联 HPLC 定量结果。确认分析后可继续选点，或「结束并汇总」并打开「进一步分析」。见[练习步骤](docs/USER_GUIDE.md#练习一轮条件筛选)。

**学校订阅**　在 Windows 的「设置 → 学校账号」中选择并核对学校登录页，填入账号和密码后点「保存并启用」。复旦预设使用 WebVPN 左侧「统一认证」。旧版账号需确认改绑才会在 UIS 页面填入，默认由本人提交。也可以继续手动登录。在「全文与 SI」粘贴 DOI 后选「通过学校批量下载」，或在查文献的对话中说“下载前 3 篇到当前项目”。完整 PDF 存入对应项目的「论文」目录。支持的访问方式和限制见[学校登录说明](docs/LITERATURE_PAPERSEARCH.md#学校登录与项目归档)。

模型会处理提问、与任务有关的数据摘要或文档片段。请只提交获准向所选模型服务发送的资料。计算和文件解析由应用中的相应工具完成。文献需要核对原文，实验方案与优化推荐均须人工审核。

## 工具与工作区

在对话框下方选择工作文件夹。可以直接说“查找数据目录里的 CSV 文件，把清单保存到结果/文件清单.md”。助手会在写入本地文件前展示变更，确认后才保存。详见[本地文件夹使用说明](docs/USER_GUIDE.md#在工作文件夹中操作)。

点击「搜索」或按 Ctrl+K 查找对话、项目和工具。点击「工具箱」直接在侧栏展开所有工具，按名称进入工作区，按右侧箭头查看子页面。切换工具时保留侧栏布局。按 Ctrl+\ 打开或收起 AI 助手。

- **项目（`/project`）**：包含 **默认工作区**、用户自定义独立项目工作区与 **创建项目**。支持挂载本机磁盘文件夹、实时浏览预览文件并按 `projectId` 隔离或共享全流程科学实验数据。
- **探索类工具**
  1. **`Experiment`（`/experiment`）**：多智能体实验研究总控平台，展开 7 个三级功能页：**Overview**、**Research Workflow**（按需智能拆解、结构化 JSON 总线、HITL 人工审核关卡与失败无损重试）、**Agent Management**、**Design**（`/design` 首轮全因子/部分因子/Plackett-Burman/LHS/Sobol 实验设计、配液计量与 SOP，支持一键接收 `/lookup` 与 `Preview` 提取的文献筛选表格与反应因子范围）、**Separate**（`/separate` SMILES 极性解析、净室像素级 TLC $R_f$ 识别与拖拽校准、带不确定度的洗脱剂推荐与硅胶柱层析梯度规划）、**Optimization**（`/optimization` 混合变量 ARD-GP、`EI`/`TS`/`q-EHVI`/`UCB`/`Active Learning` 多目标 Pareto 寻优、文献 SOTA 基准双序列散点叠绘及独立子进程 `EDBO+` / `Atlas` 适配器）与 **Research History**（审计谱系与 `v1 -> v2` 历史数据一键无损迁移）。其中 `/design`、`/separate`、`/optimization` 既可独立调用，也可由 `Experiment` 总控通过结构化 JSON 自动编排。
  2. **`Literature`（`/literature`）**：支持 OpenAlex、Europe PMC、PubMed、arXiv、Crossref 并行检索与去重，核验 DOI，查看题名、摘要和引文。可另接 [PaperSearch](https://github.com/dr-dumpling/PaperSearch) 使用扩展功能。在文献页选择下载目标项目并勾选「同步到阅读库」，可将有权下载的 PDF 归入项目并在阅读器中打开。详见 [文献使用指南](docs/LITERATURE_PAPERSEARCH.md)。
  3. **`Draw`（`/draw`）**：Reactio Draw 离线二维化学结构与反应式绘制，支持 ChemDraw CDX / CDXML 导入导出、空格 3D 预览，以及接收 `/lookup` 与 PDF 阅读器识别的化学结构 `SMILES` / `reactionSmiles` 一键上画布。
  4. **`Model`（`/model`）**：三维原子、分子与晶体结构建模。
- **文献与数据类工具**
  1. **`论文查阅`（`/lookup`）**：免密钥公开接口优先的一级学术论文查阅与跨模块实验闭环引擎。
     - **7 大免密钥全球公开学术源（Zero-Key Open Academic Databases）**：输入中英科研问题、关键词或 DOI 后自动拆解多路检索词，经 Windows 系统代理无痕通道并发查阅 **`OpenAlex`**、**`Crossref`**、**`Europe PMC`**（含开放获取 JATS XML 正文实验与结果段落提取）、**`PubMed (NCBI E-Utilities)`**、**`arXiv`**、**`Semantic Scholar`** 与 **`DBLP`**，按 DOI 与规范化标题融合去重；提供 **撤稿/勘误红色预警**、**OpenAlex 公开期刊指标**（2 年篇均被引与 `h-index`，明确标注非 JIF 公开来源）、**引文滚雪球双向追踪 `-> /knowledge` 知识网络**、开放获取全文 PDF 校验入库、本地多篇 PDF IndexedDB 秒级全文检索、**`.bib`/`.ris`/DOI 批量幻觉引文核验雷达**、**6 种标准引文格式**（`GB/T 7714-2015`、`ACS`、`APA 7th`、`BibTeX`、`RIS`、`CSL-JSON`）与 **PRISMA 检索方法学 Markdown 导出**。
     - **6 大「从文献到实验」跨模块科研闭环（Paper-to-Experiment Closed Loops）**：
       1. **PDF / SI 多栏表格重构与 150+ 化学结构 OCSR**：原生重构正文/补充材料多栏条件筛选表（支持导出 `CSV` 与 **`-> /design`** 一键预填首轮 DoE 实验矩阵），离线识别 150+ 化学名与 IUPAC 实体为 `SMILES` / `reactionSmiles` 并 **`-> /draw`** 一键送入 Reactio 二维画布；
       2. **SI 谱图表征指纹提取直连 `/spectrum`**：自动从 SI 抽取 `1H NMR`、`13C NMR`、`HRMS`、`IR`、`HPLC tR` 表征指纹，一键 **`-> /spectrum`** 与本地实测峰实时匹配及残差核验；
       3. **`PdfReader` 三态双栏精读与实验步骤卡片**：阅读器支持 **正文 PDF ↔ SI PDF 并排对照**、**正文 PDF ↔ 段落级双语学术精读对照**（220+ 科学术语彩色锚定胶囊、可选 AI 深度学术精译、单击中文段落反向高亮左侧英文原句、自动接入盲审脱敏）及 **正文 PDF ↔ 本页表格 CSV / 化学 SMILES 解析面板**，配合 `Ctrl+Shift+P` 实验步骤卡片抽屉；
       4. **课题 / 作者 ORCID / 期刊 ISSN 追踪订阅**：支持项目级多维订阅与一键巡检生成 **《项目课题追踪新文献简报》**（`NEW` 增量标记、一键并入当前查阅或导出 `.md`）；
       5. **实测结果 vs 文献 SOTA 基准对比与 `/optimization` 联动**：渲染双序列散点叠绘图（文献 SOTA 菱形基准 vs 本项目实测点）、自动诊断产率差距与反应条件温和度、一键生成可引用 `Discussion` 对比段落，并支持一键 **`-> /optimization`** 推送贝叶斯优化基准叠绘；
       6. **本地 Zotero 授权双向增量同步**：强制执行 10 分钟有效期 **`Dry-Run` 变更预览与人工授权**，自动写入 `#已核验DOI` / `#⚠️撤稿预警` / `#含实验步骤卡` 标签、本地 PDF 附件与结构化实验步骤笔记；当 Zotero 关闭或只读时支持无损导出 `.ris` 与 `CSL-JSON` 兼容包。主对话与右侧 AI 助手同步开放自然语言查阅与上述闭环工具。
  2. **`Preview`（`/preview`）**：完整承接本地 **PDF 阅读器**（**正文 PDF ↔ 补充材料 SI / 同篇跨页双栏对照**、**正文 PDF ↔ 段落级双语精读对照**、**正文 PDF ↔ 本页表格重构与化学 SMILES 解析**、划词摘录笔记、`Ctrl+Shift+P` 提取实验步骤卡片、解读/中译、复制带页码引用、三色高亮批注、智能章节速览与搜索命中预览、导读面板 `[p.X]` 页码胶囊一键跳转、书签、收藏、带批注导出）、**论文查阅台**、**收藏文献**、**文献文件夹管理** 及跨文件夹 **知识网络**。
  3. **`Data`（`/data`）**：通用科学数据统计、拟合与可视化。
  4. **`Spectrum`（`/spectrum`）**：统一光谱与色谱定量分析平台（已 100% 无损整合原 `HPLC` 模块，旧 `/hplc` 路由自动隐藏重定向至 `/spectrum/hplc`），展开 8 个三级功能页：**Overview**、**HPLC Analysis**（完整保留 RAR/ZIP/PDF/Excel 批量解析、2024/2025 光还原核验预设、多层表头统计表、单 PDF 统计与 DeepSeek 趋势图）、**Data Import**（OpenReadout 兼容 8 类厂商格式识别转换）、**Chromatogram**（MOCCA2 兼容 AsLS/SNIP 基线校正与 Savitzky-Golay 寻峰）、**Peak Integration**（二维 UV-DAD 余弦谱图峰纯度、Gaussian/EMG 重叠峰解卷积、手动积分边界微调，以及接收 `/lookup` SI 谱图指纹 `1H NMR` / `13C NMR` / `HRMS` / `IR` / `HPLC tR` 进行实测峰匹配与残差核验）、**Calibration**（内外标加权校准）、**Batch Analysis**（批量定量与 Z-score 离群质控）与 **Reports**，定量结果一键推送至 `Optimization` 直接读取。
  5. **`Structure`（`/structure`）**　查看三维分子轨迹（LAMMPS / DCD / XYZ 等），按 ID 追踪原子，设置标注、配色、原子对截断与周期复制。支持右侧对话调图、集体变量分析及带标注的 PNG 和坐标 CSV 导出，兼容 `/molecule`。
  6. **`Wavefunction`（`/wavefunction`）**：三维电子波函数、等值面与 Multiwfn / Bader 体数据积分。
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
- 完成 `npm run build` 后，可单独运行 `npm run test:desktop:sections` 检查侧栏分区和辅助功能，运行 `npm run test:desktop:study` 检查实验设计、色谱回填、优化及阶段报告。
- Windows 上可用 `npm run test:desktop:campus` 验证登录隔离、访问受限时的提示、批量队列与项目存储。此测试使用 PowerShell 7 和仅本机可达的临时 HTTPS 站点，无需真实账号。
- 另可用 `npm run test:desktop:account` 测试加密保存、冷启动后按需登录、额外验证、会话复用和删除账号。此测试使用临时 Windows 资料库和虚构的学校账号。
- 用 `npm run test:workspace:desktop` 验证选择目录、检索、写入确认、冲突保护、只读、运行本地命令与右侧对话。仅系统选择器回执和模型答复使用样例。
- `npm run test:skills:desktop`：构建并运行统一 Skill 架构与四大实验模块实机 Electron 端到端验收。
- `npm run test:lookup:desktop`：构建并运行「论文查阅（`/lookup`）」七大公开学术接口实时联调、引文滚雪球追踪、批量幻觉引文核验、课题/ORCID/ISSN 追踪简报、PDF 双语精读对照与多栏表格/化学 SMILES OCSR（直连 `/design` 与 `/draw`）、SI 谱图指纹直连 `/spectrum`、SOTA 基准叠绘直连 `/optimization` 及 Zotero `Dry-Run` 授权同步实机验收。
- 用 `npm run test:reaction:desktop` 验证资料绑定、反应项目、六阶段研究记录和重启恢复。模型请求发送至本机测试服务，科研计算、导入导出和对话操作由应用实际执行。
- 用 `npm run dist:win` 构建本地测试版。在 `release/v<版本号>` 中可找到 NSIS 安装包、免安装 ZIP、`win-unpacked` 和 `SHA256SUMS.txt`。本地版本可包含实验室工作簿和本地文献题录，请勿直接公开分发。
- 用 `node scripts/verify-windows-release.mjs --local` 在独立预览目录验证本地包。脚本核对校验值，分别解包并启动程序，检查对话入口、Python 和 HPLC 数据读取。不会执行系统安装和卸载。

完整环境配置（含可选 `EDBO+` / `Atlas` 独立 Python 虚拟环境）与许可证审计见 [统一 Skill 架构、许可证报告与 Windows 运行打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) 及 [开发日志](DEVELOPMENT_LOG.md)。

## 文档索引

- [统一 Skill 架构、许可证与 Windows 打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) · [开发日志](DEVELOPMENT_LOG.md)
- [使用说明](docs/USER_GUIDE.md) · [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
