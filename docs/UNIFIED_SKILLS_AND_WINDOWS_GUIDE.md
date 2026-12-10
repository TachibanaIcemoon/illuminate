# Illuminate 统一 Skill 架构、开源许可证合规报告与 Windows 运行打包指南

本文档汇总 `feature/illuminate-unified-skills` 分支交付的 **统一 Skill 架构（Unified Skill Architecture）**、**开源依赖与许可证合规审计报告**、**完整测试验证报告** 及 **Windows 源码运行与安装包打包说明**。

---

## 一、开源依赖与许可证合规审计报告

在集成色谱解析、实验设计、分离纯化、多目标贝叶斯优化与学术文献引擎前，已对全部参考及调用项目执行逐项许可证审计：

| 模块 / 功能域 | 参考或调用项目 | 上游许可证 | 集成方式与代码边界 | 合规结论 |
| --- | --- | --- | --- | --- |
| **Spectrum（色谱信号分析）** | [Bayer-Group/MOCCA (MOCCA2)](https://github.com/Bayer-Group/MOCCA) | `MIT License` | 参照公开论文（AsLS 基线、SNIP、Savitzky-Golay 导数寻峰、二维 UV-DAD 余弦谱图纯度 $\cos\theta$、Gaussian/EMG 解卷积）以 TypeScript 净室独立实现（`src/shared/unified-skills/spectrum-pipeline.ts`），未混入上游源码 | 完全合规，已在 `THIRD_PARTY_NOTICES.md` 致谢 |
| **Spectrum（多厂商文件读取）** | [openreadout/openreadout](https://github.com/openreadout/openreadout) | `MIT OR Apache-2.0` 双许可 | 独立实现 8 类厂商/标准格式（Agilent、Waters、Shimadzu、Thermo、JASCO、PerkinElmer、JCAMP-DX、CSV/TSV）识别与标准化转换器，并与 Illuminate 原生 HPLC PDF/RAR/Excel 解析层融合 | 完全合规，已在 `THIRD_PARTY_NOTICES.md` 致谢 |
| **Design（首轮实验设计 DoE）** | [pydoe/pydoe](https://github.com/pydoe/pydoe) & [SciPy `stats.qmc`](https://docs.scipy.org/doc/scipy/reference/stats.qmc.html) | `BSD-3-Clause License` | 参照 Box-Hunter 生成元、Plackett-Burman (1946) 正交矩阵、Maximin 拉丁超立方与 Joe-Kuo Sobol 方向数公开数学定义，以纯 TypeScript 实现（`src/shared/unified-skills/doe-engine.ts`） | 完全合规，已在 `THIRD_PARTY_NOTICES.md` 致谢 |
| **Separate（分子极性与柱层析）** | [Discovery_of_column_chromatography](https://github.com/woshixuhao/Discovery_of_column_chromatography) & [rdkit/rdkit](https://github.com/rdkit/rdkit) | `Apache-2.0` / `BSD-3-Clause` | 基于 Ertl TPSA、Crippen $\log P$、Snyder 洗脱强度 $\varepsilon^0$ 与 Still 快速硅胶柱层析准则独立实现，显式标注预测适用域与 $\pm\sigma_{R_f}$ 不确定度区间 | 完全合规，已在 `THIRD_PARTY_NOTICES.md` 致谢 |
| **Separate（TLC 图像识别）** | [boxuan-zhao/TLC2.0](https://github.com/boxuan-zhao/TLC2.0) | **无标准开源许可证（All Rights Reserved）** | **严格执行许可证排除策略：0 字节引入**（未下载、未引用、未衍生亦未复制 `TLC2.0` 任何代码或权重）。采用经典数字图像处理（水平亮度梯度投影 + 局部对比度连通域斑点检测 + 鼠标拖拽校准）净室重写 | **100% 规避无许可代码侵权风险** |
| **Optimization（反应贝叶斯优化）** | [doyle-lab-ucla/edboplus](https://github.com/doyle-lab-ucla/edboplus) | `MIT License` | 通过独立子进程 JSON 桥接器 `electron/bo-python-bridge.ts`（`shell: false`，环境变量 `ILLUMINATE_EDBOPLUS_PYTHON`）在独立 Python 虚拟环境中调用；不与 Atlas 混合内部代码 | 完全合规，支持独立环境插拔 |
| **Optimization（混合核与未知约束 BO）** | [the-matter-lab/atlas](https://github.com/the-matter-lab/atlas) & [olympus](https://github.com/the-matter-lab/olympus) | `MIT License` | 通过独立子进程 JSON 桥接器 `electron/bo-python-bridge.ts`（`shell: false`，环境变量 `ILLUMINATE_ATLAS_PYTHON`）在独立 Python 虚拟环境中调用；未安装外部 pip 包时使用本机 Python `scipy`/`torch` 子进程或内置 TS ARD-GP | 完全合规，零内部代码混用 |
| **Literature（学术文献引擎）** | [dr-dumpling/PaperSearch](https://github.com/dr-dumpling/PaperSearch) (`v0.9.1`) | `AGPL-3.0-only` | 维持已有外部 CLI 进程外调用架构（`electron/paper-search-adapter.ts`，`shell: false`），不修改、不内嵌、不捆绑分发 PaperSearch 源码或二进制 | 严格保持 `AGPL-3.0` 独立进程边界 |

---

## 二、Windows 运行与安装包打包说明

### 2.1 系统与开发依赖要求

- **操作系统**：Windows 10 / Windows 11 x64
- **Node.js**：`24.x`（随附 `npm`）
- **科学 Python 运行时（可选增强）**：
  - 打包发行版在 `resources/atomic-runtime/` 随附嵌入式 Python 3.13 科学运行时；
  - 开发态下 `BoPythonBridge` 自动探测系统 `python`（支持 `numpy`、`scipy`、`torch` 独立子进程 ARD-GP 优化）；
  - 如需接入完整上游 `EDBO+` 或 `Atlas` 独立虚拟环境，可分别创建两个互不干扰的虚拟环境并通过环境变量指向解释器路径：

```powershell
# 可选 1：配置独立 EDBO+ Python 环境（与 Atlas 完全隔离）
python -m venv C:\venvs\illuminate-edboplus
C:\venvs\illuminate-edboplus\Scripts\pip install edboplus scipy torch
$env:ILLUMINATE_EDBOPLUS_PYTHON = "C:\venvs\illuminate-edboplus\Scripts\python.exe"

# 可选 2：配置独立 Atlas Python 环境（与 EDBO+ 完全隔离）
python -m venv C:\venvs\illuminate-atlas
C:\venvs\illuminate-atlas\Scripts\pip install matter-atlas scipy torch
$env:ILLUMINATE_ATLAS_PYTHON = "C:\venvs\illuminate-atlas\Scripts\python.exe"
```

> 未配置上述两个可选虚拟环境时，`Optimization` 会自动优先调用本机 Python `scipy.optimize` (L-BFGS-B ARD-GP) 独立子进程或内置确定性 TypeScript ARD-GP 引擎，并在界面顶部徽章如实披露当前执行模式（`isolated-python-package` / `isolated-python-scipy-torch` / `typescript-ard-gp`）。

### 2.2 从源码运行与热重载开发

```powershell
# 1. 安装锁定依赖
npm ci

# 2. 启动开发模式（编译主进程 + Vite 热更新 + 启动 Electron 桌面窗口）
npm run dev

# 3. 生产构建并启动完整桌面版（先执行双端 TypeScript 类型检查 + 全量 Vitest + 打包构建）
npm start
```

### 2.3 执行自动化测试与桌面端到端验收

```powershell
# 双端 TypeScript 类型检查（Renderer + Electron Main）
npm run typecheck

# 全量单元与集成测试（96 个测试文件，669 项测试）
npm test

# 统一 Skill 架构 + 三级侧边栏 + Spectrum/HPLC + Design/Separate/Optimization/Experiment 实机桌面验收
npm run test:skills:desktop

# 原有 HPLC 桌面导入导出回归验收 & Electron 设置/白屏回归验收
npm run test:hplc:desktop
npm run test:electron
```

### 2.4 Windows 安装程序（NSIS `.exe`）与免安装版（Portable `.zip`）打包

```powershell
# 构建 Windows 本地测试安装包与免安装归档（输出至 .qa/windows-preview/）
npm run dist:win

# 构建正式公开发布产物（生成 NSIS Setup .exe、Portable .zip 与 SHA256SUMS.txt）
npm run dist:win:public
```

- 应用用户数据与项目级统一科学数据库默认存储于 `%APPDATA%\illuminate\`：
  - 原有文献库：`%APPDATA%\illuminate\library.json`
  - 原有 HPLC 批次：`%APPDATA%\illuminate\HPLC\`
  - 原有反应记录：`%APPDATA%\illuminate\Reactions\`
  - **新增项目统一科学数据库（Schema v2）**：`%APPDATA%\illuminate\UnifiedExperiments\<projectId>.v2.json`（首次加载或点击「迁移历史数据」时自动从 `Reactions/` 与 `HPLC/` 执行无损幂等 `v1 -> v2` 迁移，不删除、不篡改任何历史文件）。

---

## 三、完整测试与科学计算验收报告摘要

| 验收大类 | 验证子项 | 实测结果 |
| --- | --- | --- |
| **1. 静态检查与单元测试** | `npm run typecheck` + `vitest run`（97 文件 / 96 执行） | **0 类型错误；669/669 测试通过（0 失败）** |
| **2. 三级侧边栏导航测试** | `项目` + `探索`（4 项 L2）+ `数据`（5 项 L2）+ `终端`；`Experiment`（7 项 L3）与 `Spectrum`（8 项 L3）折叠/展开；单行排版无截断无溢出（`sidebarOverflowCount = 0`, `wrappedLabels = []`）；`webContents.reload()` 刷新后二级/三级高亮精确恢复 | **全部通过（实机 Electron 验证）** |
| **3. HPLC 整合与残留清理** | `数据 -> Spectrum -> HPLC Analysis` 读取批次、峰面积统计、标准曲线、CSV 与 `.xlsx` 工作簿导出；`v1 -> v2` 历史批次无损迁移（`migratedSpectrumBatches = 1`，原批次原样保留）；独立二级 `HPLC` 导航彻底移除（`standaloneHplcRemoved = true`）；旧 `?workspace=hplc` / `/hplc` 隐藏重定向至 `Spectrum -> HPLC Analysis` | **全部通过（含 `hplc-desktop.mjs` 回归）** |
| **4. 多智能体总控测试** | `Experiment` 按需拆解「帮我研究 HMF 到 DFF 的选择性氧化」，通过 `StructuredAgentBus` 以严格 JSON Schema 调用 `Literature`、`Design`、`Spectrum`、`Optimization`、`Separate`；验证 `Waiting for Approval` 人工审核批准流转、失败节点保留上游结果无损重试与综合研究结论生成 | **全部通过（单元 + 实机 Electron 验证）** |
| **5. 科学计算准确性测试** | `Design`（全因子 / $2^{k-p}$ 部分因子分辨度 / Plackett-Burman 正交性 / LHS 分层性 / 16D Sobol 二进平衡 / 配液摩尔计量）；`Separate`（SMILES Ertl TPSA & Crippen $\log P$ / 合成校准 TLC 板像素 $R_f$ 误差 $< 0.02$ 与拖拽校准 / 带 $\pm\sigma_{R_f}$ 不确定度洗脱推荐）；`Spectrum`（MOCCA2 AsLS 基线、UV-DAD $\cos\theta$ 峰纯度、Gaussian/EMG 解卷积残差收敛、外标/内标 $R^2 > 0.999$、Z-score 离群检测）；`Optimization`（本机 Python 3.13 `scipy 1.17.1` + `torch 2.10.0` 独立子进程 ARD-GP、`q-EHVI` 多目标 Pareto 前沿 3 点与超体积 `HV = 535258`、Probit GP 未知可行域分类器） | **全部通过（合成基准数据均在界面醒目标注，绝不混充真实实验谱图）** |
