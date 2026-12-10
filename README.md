# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

illuminate 是面向化学与材料实验科研工作流的 Windows 桌面平台。采用统一的 **`SkillRegistry` + `SkillRuntime` 三级技能架构**、蓝白简约 + macOS 26 Liquid Glass 界面体系，以及项目级统一科学数据图谱（Schema v2），支持从多智能体总控（`Experiment`）、自然语言对话或各专业工作台无缝协同完成文献调研、首轮实验设计、谱图/HPLC 定量、多目标贝叶斯优化与分离纯化。

## 统一三级侧边栏与技能架构

左侧导航栏由 `SkillRegistry` 自动生成，所有非主对话工作区右侧均常驻可收起（`Ctrl+\`）、可拖拽缩放的 **AI 技能助手侧栏**：

- **项目（`/project`）**：包含 **默认工作区**、用户自定义独立项目工作区与 **创建项目**。支持挂载本机磁盘文件夹、实时浏览预览文件并按 `projectId` 隔离或共享全流程科学实验数据。
- **探索（`Explore`）**——可折叠一级分组，包含 4 个二级 Skill：
  1. **`Experiment`（`/experiment`）**：多智能体实验研究总控平台，展开 7 个三级功能页：**Overview**、**Research Workflow**（按需智能拆解、结构化 JSON 总线、HITL 人工审核关卡与失败无损重试）、**Agent Management**、**Design**（`/design` 首轮全因子/部分因子/Plackett-Burman/LHS/Sobol 实验设计、配液计量与 SOP）、**Separate**（`/separate` SMILES 极性解析、净室像素级 TLC $R_f$ 识别与拖拽校准、带不确定度的洗脱剂推荐与硅胶柱层析梯度规划）、**Optimization**（`/optimization` 混合变量 ARD-GP、`EI`/`TS`/`q-EHVI`/`UCB`/`Active Learning` 多目标 Pareto 寻优及独立子进程 `EDBO+` / `Atlas` 适配器）与 **Research History**（审计谱系与 `v1 -> v2` 历史数据一键无损迁移）。其中 `/design`、`/separate`、`/optimization` 既可独立调用，也可由 `Experiment` 总控通过结构化 JSON 自动编排。
  2. **`Literature`（`/literature`）**：以受控进程外 [PaperSearch](https://github.com/dr-dumpling/PaperSearch)（`v0.9.1`）为底层引擎的原生学术文献平台，保留全部 7 个三级子页面（`Search`、`Full Text`、`Metrics`、`Citations`、`Downloads`、`Zotero`、`Literature Settings`）。详见 [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md)。
  3. **`Draw`（`/draw`）**：Reactio Draw 离线二维化学结构与反应式绘制，支持 ChemDraw CDX / CDXML 导入导出与空格 3D 预览。
  4. **`Model`（`/model`）**：三维原子、分子与晶体结构建模。
- **数据（`Data`）**——可折叠一级分组，包含 5 个二级 Skill：
  1. **`Preview`（`/preview`）**：完整承接本地 **PDF 阅读器**（高亮批注、书签、收藏、带批注导出及 **正文 PDF ↔ 补充材料 SI 一键切换**）、**收藏文献**、**文献文件夹管理** 及跨文件夹 **知识网络**。
  2. **`Data`（`/data`）**：通用科学数据统计、拟合与可视化。
  3. **`Spectrum`（`/spectrum`）**：统一光谱与色谱定量分析平台（已 100% 无损整合原 `HPLC` 模块，旧 `/hplc` 路由自动隐藏重定向至 `/spectrum/hplc`），展开 8 个三级功能页：**Overview**、**HPLC Analysis**（完整保留 RAR/ZIP/PDF/Excel 批量解析、2024/2025 光还原核验预设、多层表头统计表、单 PDF 统计与 DeepSeek 趋势图）、**Data Import**（OpenReadout 兼容 8 类厂商格式识别转换）、**Chromatogram**（MOCCA2 兼容 AsLS/SNIP 基线校正与 Savitzky-Golay 寻峰）、**Peak Integration**（二维 UV-DAD 余弦谱图峰纯度、Gaussian/EMG 重叠峰解卷积与手动积分边界微调）、**Calibration**（内外标加权校准）、**Batch Analysis**（批量定量与 Z-score 离群质控）与 **Reports**，定量结果一键推送至 `Optimization` 直接读取。
  4. **`Structure`（`/structure`）**：三维分子轨迹（LAMMPS / DCD / XYZ）与集体变量分析（兼容 `/molecule`）。
  5. **`Wavefunction`（`/wavefunction`）**：三维电子波函数、等值面与 Multiwfn / Bader 体数据积分。
- **终端（`/terminal`）**：单击直达，支持 **PowerShell**、**CMD** 与 **SSH / SFTP** 快速切换及右侧 AI 实时命令执行。

## Download

Windows x64 用户可在 [发行版页面](https://github.com/TachibanaIcemoon/illuminate/releases) 下载软件：

- **Windows Installer**：下载 `illuminate-Setup-0.2.0.exe` 并运行。
- **Windows Portable**：下载 `illuminate-Portable-0.2.0.zip`，完整解压后打开 `illuminate.exe`。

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
- `npm test`：运行全量 Vitest 单元与集成测试套件。
- `npm run test:skills:desktop`：构建并运行统一 Skill 架构与四大实验模块实机 Electron 端到端验收。
- `npm run dist:win`：构建 Windows NSIS 安装包与 Portable 免安装版。

完整环境配置（含可选 `EDBO+` / `Atlas` 独立 Python 虚拟环境）与许可证审计见 [统一 Skill 架构、许可证报告与 Windows 运行打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) 及 [开发日志](DEVELOPMENT_LOG.md)。

## 文档索引

- [统一 Skill 架构、许可证与 Windows 打包指南](docs/UNIFIED_SKILLS_AND_WINDOWS_GUIDE.md) · [开发日志](DEVELOPMENT_LOG.md)
- [使用说明](docs/USER_GUIDE.md) · [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
