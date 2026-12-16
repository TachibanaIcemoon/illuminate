# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

[下载 Windows 安装版与免安装版](https://github.com/TachibanaIcemoon/illuminate/releases) · [使用说明](docs/USER_GUIDE.md) · [更新日志](CHANGELOG.md)

illuminate 是面向化学和材料研究的 Windows 桌面平台。在对话中提出课题，查看按相关性整理的文献、初版方案与候选条件。可以直接拖入表格、谱图和结构文件，或在原对话里回填实测值、比较结果和规划下一轮。

## 从对话开始

1. 从「设置 → AI 模型」配置服务并测试连接。按 Ctrl+N 发起一个课题，写清反应体系、目标产物和允许的条件范围。
2. 打开回复里的结果卡片。右侧自动接续原会话，继续说“把横轴换成时间，加上回归线”或“比较这几组中产率最高的一组”。用「完整工具」展开专业参数。
3. 在同一对话汇总各轮结果，导出报告。按 Ctrl+K 查找历史对话和工具，设置里的「使用教程」提供带步骤的练习。

**语音输入**　按住 F8 或输入框旁的麦克风，说完松开，核对转写文字后再发送。在「设置 → 通用 → 语音输入」中可自定义按键和识别引擎。默认使用 Windows 本机听写。选择 DeepSeek 云端听写并保存后，松开按键会将当次录音发送到 DeepSeek 官方语音接口，按音频时长计费。

**对话管理**　右键点击最近对话或点击行末的「···」，可以重命名、移动到其他项目或删除对话。移动对话会保留消息和草稿，引用的文件和分析结果仍在原项目中。

模型会处理提问、与任务有关的数据摘要或文档片段。请只提交获准向所选模型服务发送的资料。计算和文件解析由应用中的相应工具完成。文献需要核对原文，实验方案与优化推荐均须人工审核。

## 工具与工作区

在对话框下方选择工作文件夹。可以直接说“查找数据目录里的 CSV 文件，把清单保存到结果/文件清单.md”。助手会在写入本地文件前展示变更，确认后才保存。详见[本地文件夹使用说明](docs/USER_GUIDE.md#在工作文件夹中操作)。

点击「搜索」或按 Ctrl+K 查找对话、项目和工具。点击「工具箱」直接在侧栏展开所有工具，按名称进入工作区，按右侧箭头查看子页面。切换工具时保留侧栏布局。按 Ctrl+\ 打开或收起 AI 助手。

- **项目（`/project`）**：包含 **默认工作区**、用户自定义独立项目工作区与 **创建项目**。支持挂载本机磁盘文件夹、实时浏览预览文件并按 `projectId` 隔离或共享全流程科学实验数据。
- **探索类工具**
  1. **`Experiment`（`/experiment`）**：多智能体实验研究总控平台，展开 7 个三级功能页：**Overview**、**Research Workflow**（按需智能拆解、结构化 JSON 总线、HITL 人工审核关卡与失败无损重试）、**Agent Management**、**Design**（`/design` 首轮全因子/部分因子/Plackett-Burman/LHS/Sobol 实验设计、配液计量与 SOP）、**Separate**（`/separate` SMILES 极性解析、净室像素级 TLC $R_f$ 识别与拖拽校准、带不确定度的洗脱剂推荐与硅胶柱层析梯度规划）、**Optimization**（`/optimization` 混合变量 ARD-GP、`EI`/`TS`/`q-EHVI`/`UCB`/`Active Learning` 多目标 Pareto 寻优及独立子进程 `EDBO+` / `Atlas` 适配器）与 **Research History**（审计谱系与 `v1 -> v2` 历史数据一键无损迁移）。其中 `/design`、`/separate`、`/optimization` 既可独立调用，也可由 `Experiment` 总控通过结构化 JSON 自动编排。
  2. **`Literature`（`/literature`）**：以受控进程外 [PaperSearch](https://github.com/dr-dumpling/PaperSearch)（`v0.9.1`）为底层引擎的原生学术文献平台，保留全部 7 个三级子页面（`Search`、`Full Text`、`Metrics`、`Citations`、`Downloads`、`Zotero`、`Literature Settings`）。详见 [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md)。
  3. **`Draw`（`/draw`）**：Reactio Draw 离线二维化学结构与反应式绘制，支持 ChemDraw CDX / CDXML 导入导出与空格 3D 预览。
  4. **`Model`（`/model`）**：三维原子、分子与晶体结构建模。
- **文献与数据类工具**
  1. **`论文查阅`（`/lookup`）**：公开接口优先的一级学术论文查阅模块。无需配置商业 API Key 或外部 CLI，输入科研问题、关键词或 DOI 后自动拆解多路中英检索词，并发查阅 **`OpenAlex`**、**`Crossref`**、**`Europe PMC`**（含开放获取 JATS XML 正文实验与结果段落提取）、**`PubMed (NCBI)`**、**`arXiv`**、**`Semantic Scholar`** 与 **`DBLP`** 七大免密钥公开学术源，按 DOI 与规范化标题融合去重，提供 **撤稿/勘误预警**、**OpenAlex 公开期刊指标**、**项目查阅历史快照与增量查新（`NEW`）**、**多篇引文滚雪球追踪（共同引用基石与施引前沿）+ 一键送入 `/knowledge` 知识网络**；支持一键从公开开放获取渠道校验拉取 PDF 直达阅读器精读，同时提供本地多篇 PDF IndexedDB 持久化秒级原文检索、跨篇横向对比与 **反应条件结构化抽取 → 一键导入 `/design` 实验设计**、**`.bib`/`.ris`/DOI 批量引文核验打假**、**6 种标准引文格式**（`GB/T 7714`、`ACS`、`APA`、`BibTeX`、`RIS`、`CSL-JSON`）与 **PRISMA 检索综述初稿** 导出。
  2. **`Preview`（`/preview`）**：完整承接本地 **PDF 阅读器**（**正文 PDF ↔ 补充材料 SI / 同篇跨页双栏同屏对照**、划词摘录笔记、提取实验步骤卡片、解读/中译、复制带页码引用、三色高亮批注、智能章节速览与搜索命中预览、导读面板 `[p.X]` 页码胶囊一键跳转、书签、收藏、带批注导出）、**论文查阅台**、**收藏文献**、**文献文件夹管理** 及跨文件夹 **知识网络**。
  3. **`Data`（`/data`）**：通用科学数据统计、拟合与可视化。
  4. **`Spectrum`（`/spectrum`）**：统一光谱与色谱定量分析平台（已 100% 无损整合原 `HPLC` 模块，旧 `/hplc` 路由自动隐藏重定向至 `/spectrum/hplc`），展开 8 个三级功能页：**Overview**、**HPLC Analysis**（完整保留 RAR/ZIP/PDF/Excel 批量解析、2024/2025 光还原核验预设、多层表头统计表、单 PDF 统计与 DeepSeek 趋势图）、**Data Import**（OpenReadout 兼容 8 类厂商格式识别转换）、**Chromatogram**（MOCCA2 兼容 AsLS/SNIP 基线校正与 Savitzky-Golay 寻峰）、**Peak Integration**（二维 UV-DAD 余弦谱图峰纯度、Gaussian/EMG 重叠峰解卷积与手动积分边界微调）、**Calibration**（内外标加权校准）、**Batch Analysis**（批量定量与 Z-score 离群质控）与 **Reports**，定量结果一键推送至 `Optimization` 直接读取。
  5. **`Structure`（`/structure`）**　查看三维分子轨迹（LAMMPS / DCD / XYZ 等），按 ID 追踪原子，设置标注、配色、原子对截断与周期复制。支持右侧对话调图、集体变量分析及带标注的 PNG 和坐标 CSV 导出，兼容 `/molecule`。
  6. **`Wavefunction`（`/wavefunction`）**：三维电子波函数、等值面与 Multiwfn / Bader 体数据积分。
- **终端（`/terminal`）**：单击直达，支持 **PowerShell**、**CMD** 与 **SSH / SFTP** 快速切换及右侧 AI 实时命令执行。

## Download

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
npm start
```

- `npm run dev`：启动热重载桌面开发环境。
- 用 `npm test` 运行 Vitest 单元与集成测试。
- 用 `npm run test:dialog:desktop` 在临时资料目录验证对话流程。测试使用固定的模型和外部服务响应，实际运行数据计算及桌面交互。
- 用 `npm run test:workspace:desktop` 验证选择目录、检索、写入确认、冲突保护、只读、运行本地命令与右侧对话。仅系统选择器回执和模型答复使用样例。
- `npm run test:skills:desktop`：构建并运行统一 Skill 架构与四大实验模块实机 Electron 端到端验收。
- `npm run test:lookup:desktop`：构建并运行「论文查阅（`/lookup`）」七大公开学术接口实时联调、引文滚雪球追踪、批量引文核验打假、实验条件提取至 `/design` 联动及 PDF 正文/SI 双栏对照精读实机验收。
- 用 `npm run test:reaction:desktop` 验证资料绑定、反应项目、六阶段研究记录和重启恢复。模型请求发送至本机测试服务，科研计算、导入导出和对话操作由应用实际执行。
- 用 `npm run dist:win` 构建本地测试版。在 `release/v<版本号>` 中可找到 NSIS 安装包、免安装 ZIP、`win-unpacked` 和 `SHA256SUMS.txt`。本地版本可包含实验室工作簿和本地文献题录，请勿直接公开分发。
- 用 `node scripts/verify-windows-release.mjs --local` 在独立预览目录验证本地包。脚本核对校验值，分别解包并启动程序，检查对话入口、Python 和 HPLC 数据读取。不会执行系统安装和卸载。

完整环境配置（含可选 `EDBO+` / `Atlas` 独立 Python 虚拟环境）与许可证审计见 [统一 Skill 架构、许可证报告与 Windows 运行打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) 及 [开发日志](DEVELOPMENT_LOG.md)。

## 文档索引

- [统一 Skill 架构、许可证与 Windows 打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) · [开发日志](DEVELOPMENT_LOG.md)
- [使用说明](docs/USER_GUIDE.md) · [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
