# Illuminate 统一 Skill 架构重构与四大实验功能开发日志 (DEVELOPMENT_LOG)

- **基线分支与提交**：`main` @ `9c9fea6`
- **开发功能分支**：`feature/illuminate-unified-skills`（严格遵守分支隔离规范，未修改或合并至 `main`）
- **开发目标**：在保留现有 Illuminate 全部已交付能力（`Literature`、`Preview`、`Draw`、`Model`、`Data`、`Structure`、`Wavefunction`、`Terminal` 及 100% 原 `HPLC` 功能）的前提下，建立统一 Skill 代码管理体系（`SkillRegistry` + `SkillRuntime` + `SkillLifecycle`）、重构三级自动生成侧边栏导航、将 `HPLC` 无损整合入 `Spectrum`（融合 `OpenReadout` 与 `MOCCA2` 色谱分析流程）、全新开发 `Design`、`Separate`、`Optimization` 三大专业实验子技能，并统一接入 `Experiment` 多智能体总控与项目级统一科学数据存储（含 `v1 -> v2` 无损数据迁移）。

---

## 第一阶段：代码审计、许可证合规评估与独立分支创建

1. **Git 状态与工作分支建立**：
   - 核验 `git status` 为干净工作树（0 个未提交修改），确认 `main` 指向 `9c9fea6`。
   - 从 `9c9fea6` 切出独立功能分支 `feature/illuminate-unified-skills`。
2. **双 TypeScript 编译架构对齐**：
   - 项目采用 `tsconfig.json`（Renderer，`moduleResolution: "Bundler"`）与 `tsconfig.main.json`（Electron 主进程，`moduleResolution: "NodeNext"`）双编译配置。
   - 在 `src/shared/unified-skills/` 下建立前后端共享类型契约（`types.ts`）与确定性科学计算引擎（全部相对导入显式携带 `.js` 后缀），保证主进程存储/子进程桥接器与渲染层 React 工作区零重复共享同一套数据结构。
3. **开源依赖与许可证前置审计**：
   - `MOCCA2` (`MIT`)、`OpenReadout` (`MIT / Apache-2.0`)、`PyDOE` / `SciPy QMC` (`BSD-3-Clause`)、`Discovery_of_column_chromatography` (`Apache-2.0`)、`RDKit` (`BSD-3-Clause`)、`EDBO+` (`MIT`)、`Atlas` (`MIT`) 均具备清晰开源许可。
   - **`TLC2.0` (`boxuan-zhao/TLC2.0`) 无开源许可证**：严格执行净室排除（0 字节引入），TLC 图像基线/溶剂前沿/样品斑点识别与交互拖拽校准全部基于经典像素投影与连通域算法独立实现。
   - **`EDBO+` 与 `Atlas` 环境隔离**：不混合两者内部 Python 源码，通过 `electron/bo-python-bridge.ts`（`shell: false` 独立子进程 + 标准 JSON stdin/stdout 契约）分别通过 `ILLUMINATE_EDBOPLUS_PYTHON` 与 `ILLUMINATE_ATLAS_PYTHON` 隔离调用，并在本机 Python 3.13（`numpy` + `scipy` + `torch`）或纯 TypeScript ARD-GP 上提供确定性回退与真实运行模式披露。

---

## 第二阶段：统一 Skill Registry、Skill Runtime 与三级侧边栏导航

1. **统一 Skill 核心框架（`src/core/skills/`、`src/core/routing/`、`src/core/navigation/`）**：
   - `interfaces/types.ts` & `schemas/skillSchemas.ts`：定义标准 `SkillManifest`（`id`, `name`, `category: "explore" | "data" | "experiment-subskill"`, `route`, `workspace`, `icon`, `version`, `status`, `commands`, `children`, `capabilities`, `callableBy`, `dependencies`, `inputSchema`, `outputSchema`）、`SkillContext` 与 `SkillResult<T>`，基于 `zod` 实施运行时校验，并显式拦截仅靠自然语言拼接的非结构化 Agent 调用载荷。
   - `registry/SkillRegistry.ts`：集中管理全部 12 个标准 Skill（4 个 `explore` 二级技能：`Experiment`, `Literature`, `Draw`, `Model`；5 个 `data` 二级技能：`Preview`, `Data`, `Spectrum`, `Structure`, `Wavefunction`；3 个 `experiment-subskill` 专业子技能：`Design`, `Separate`, `Optimization`），提供路由解析、斜杠命令解析、依赖拓扑图校验、`callableBy` 权限检查与 `useSyncExternalStore` 响应式订阅。
   - `runtime/SkillRuntime.ts` & `lifecycle/SkillLifecycle.ts`：提供统一的 `execute(skillId, action, payload, context)` 执行入口，强制执行输入/输出 Schema 校验、调用权限校验、结构化溯源（`SkillProvenance`）、耗时统计与 6 态生命周期转换（`pending` / `running` / `waiting_approval` / `paused` / `completed` / `failed`）。
2. **蓝白简约 + macOS 26 Liquid Glass 三级自动生成侧边栏（`Sidebar.tsx`、`sidebar-skills.css`）**：
   - 保留顶部 `项目` 区域与底部 `终端`、`最近对话`、`设置`。
   - `探索` 与 `数据` 下的二级技能及三级子页面 100% 由 `skillRegistry.getNavigationGroups()` 自动驱动渲染，无硬编码重复导航。
   - `Experiment` 自动展开 7 个真实三级页面（`Overview`, `Research Workflow`, `Agent Management`, `Design`, `Separate`, `Optimization`, `Research History`）；`Spectrum` 自动展开 8 个真实三级页面（`Overview`, `HPLC Analysis`, `Data Import`, `Chromatogram`, `Peak Integration`, `Calibration`, `Batch Analysis`, `Reports`）；`Literature` 与 `Preview` 完整保留全部既有子页面与文件夹控制。
   - 支持 CSS Grid `0fr -> 1fr` 平滑折叠动画、折叠不丢失子页面状态、键盘无障碍方向键导航、跨项目记忆及浏览器刷新（`reload`）后的完整二级/三级高亮恢复，且全菜单单行排版无文字截断或溢出。

---

## 第三阶段：HPLC 无损整合入 Spectrum 与独立入口清理

1. **100% 保留原有 HPLC 能力并彻底清理独立残留**：
   - 将原 `<HplcWorkspace />` 完整嵌入 `数据 -> Spectrum -> HPLC Analysis`（`/spectrum/hplc`），100% 保留 RAR/ZIP/7z 批量解包、2024/2025 二苯甲酮光还原校准预设、多层表头统计表、单 PDF 色谱统计、标准曲线补全、DeepSeek 自然语言趋势图与 CSV/Excel 工作簿导出。
   - 从 `DATA_MODULES`、侧边栏二级菜单及斜杠技能选择器中彻底移除独立 `HPLC` 重复项；保留 `/hplc` 与 `?workspace=hplc` 隐藏向后兼容重定向，自动无感跳转至 `Spectrum -> HPLC Analysis`。
2. **11 阶段统一色谱/光谱分析引擎（`src/shared/unified-skills/spectrum-pipeline.ts` & `src/skills/data/spectrum/`）**：
   - 打通 `Import -> Format Recognition -> Preprocessing -> Baseline Correction -> Peak Detection -> Peak Integration -> Peak Identification -> Calibration -> Quantification -> Batch Analysis -> Report` 全流程。
   - 集成 **OpenReadout** 兼容的多厂商格式识别与标准化转换（Agilent, Waters, Shimadzu, Thermo, JASCO, PerkinElmer, JCAMP-DX, CSV/TSV）。
   - 集成 **MOCCA2** 兼容的 AsLS / SNIP / 滚动最小值 / 线性基线校正、Savitzky-Golay 平滑与导数寻峰、二维 UV-DAD 余弦谱图峰纯度（$\cos\theta$ 杂质共洗脱预警）、Gaussian / EMG 重叠峰非线性解卷积、手动积分边界微调、外标/内标加权线性回归校准与组内 Z-score 异常值质控。
   - 支持一键将定量产率、转化率与选择性导出为结构化 `SpectrumQuantPayload` 写入项目统一存储，供 `Optimization` 与 `Experiment` 直接读取。

---

## 第四阶段：Design 首轮实验设计技能（`/design`）

- 在 `src/shared/unified-skills/doe-engine.ts` 与 `src/skills/experiment-subskills/design/` 实现专职负责**第一轮系统实验设计**的 `Design` 模块（严格与第二轮起的贝叶斯优化解耦）：
  1. 支持中英文自然语言实验目标解析（本地确定性正则提取 + 可选 DeepSeek JSON 精炼），自动识别连续变量、离散数值变量、分类变量及固定条件。
  2. 完整实现五大正交与空间填充采样算法：**Full Factorial**、**Fractional Factorial ($2^{k-p}$ Box-Hunter 生成元与分辨度 III/IV/V 报告)**、**Plackett-Burman ($N=4..24$ Hadamard 筛选设计)**、**Maximin Latin Hypercube (LHS)** 与 **16 维 Joe-Kuo Sobol 准蒙特卡洛序列 (QMC)**，支持中心点（Center Points）与平行重复实验（Replicates）。
  3. 提供可视化因子空间分布散点图、支持单单元格人工编辑与增删行的交互式实验矩阵、精确试剂摩尔当量/称量质量/母液移液体积（$\mu\text{L}$）投料配液表、自动化标准操作规程（SOP Markdown）生成，以及 CSV / TSV / JSON 批次导出与一键同步至项目统一存储。

---

## 第五阶段：Separate 分离纯化指导技能（`/separate`）

- 在 `src/shared/unified-skills/separate-engine.ts` 与 `src/skills/experiment-subskills/separate/` 实现净室开发的分离纯化模块：
  1. **纯 TypeScript SMILES 结构与极性解析**：自动解析原子组成、分子量（MW）、芳香环与官能团、氢键供受体（HBD/HBA）、Ertl 拓扑极性表面积（TPSA）、Crippen $\log P$ 及正相硅胶极性吸附指数。
  2. **TLC 点板图像识别与交互拖拽校准**：支持上传真实 TLC 照片（并内置明确标注的『合成校准 TLC 样板』供离线算法验证），通过水平梯度投影自动定位基线与溶剂前沿、通过局部对比度连通域检测样品斑点并计算精确 $R_f = (y_{\text{base}} - y_{\text{spot}}) / (y_{\text{base}} - y_{\text{front}})$ 与相邻斑点 $\Delta R_f$；提供 SVG/Canvas 交互图层支持鼠标拖拽基线、溶剂前沿与斑点中心实时重算 $R_f$。
  3. **带适用域与不确定度的洗脱剂推荐与柱层析规划**：基于实测校准 $R_f$ 与 Snyder 洗脱强度 $\varepsilon^0$ 推荐多种二元洗脱体系（`Hexane/EtOAc`、`PE/EtOAc`、`DCM/MeOH`），显式标注预测适用范围与 $\pm\sigma_{R_f}$ 不确定度区间；自动生成快速硅胶柱规格（硅胶克数、柱内径、床高、柱体积 CV、流速）、三段阶梯洗脱梯度表、分段收集窗口及实验分离结果反馈诊断闭环。

---

## 第六阶段：Optimization 多目标贝叶斯优化技能（`/optimization`）

- 在 `src/shared/unified-skills/optimization-engine.ts`、`electron/bo-python-bridge.ts` 与 `src/skills/experiment-subskills/optimization/` 构建统一优化引擎架构：
  1. **严格区分实验输入变量与优化输出目标/约束**：支持连续、离散与分类混合输入变量（内置溶剂/配体/碱/催化剂多维物理化学描述符编码），支持单目标与多目标联合寻优（最大化产率、最大化选择性、最小化反应时间等）以及已知边界约束和 Atlas 风格未知可行域约束（Probit GP 可行性分类器 $P(\text{feasible}\mid x)$，专门处理沉淀/失活/副反应失控实验点）。
  2. **完整代理模型与采集函数矩阵**：实现 ARD Matérn 5/2、Matérn 3/2、RBF 高斯过程回归（含 LOO-$R^2$ 交叉验证与 ARD 长度尺度敏感度排序），支持 `EI`、`Thompson Sampling (TS)`、`Batch q-EHVI`、`UCB` 与 `Active Learning` 五类采集策略、精确非支配 Pareto 前沿与超体积（Hypervolume）计算、二维交互响应面（预测均值 $\mu$ / 不确定度 $\sigma$ 切换）。
  3. **独立子进程 EDBO+ Adapter 与 Atlas Adapter**：通过 `BoPythonBridge`（`shell: false`）在独立 Python 进程中运行优化计算，绝不混用 `EDBO+` 与 `Atlas` 内部源码；实时探测并诚实披露执行环境状态（`isolated-python-package` / `isolated-python-scipy-torch` / `typescript-ard-gp`）。
  4. **零重复上传闭环与人工审核（Ask-Tell + Human Review）**：一键直接导入项目库中的 `Design` 首轮矩阵与 `Spectrum` 定量结果，支持对推荐候选点勾选批准/驳回重算及在线录入新一轮实测数据（Tell）。

---

## 第七阶段：统一项目科学数据管理与 Experiment 多智能体总控（`/experiment`）

1. **项目级统一科学数据存储与 `v1 -> v2` 无损迁移（`electron/unified-experiment-store.ts`、`src/core/data/unifiedDataClient.ts`）**：
   - 建立 `Project (projectId) -> ResearchTask (taskId) -> Experiment (experimentId) -> Conditions / Samples (sampleId) / FileRefs / SpectrumResults / SeparationResults / OptimizationCampaign` 完整关联图谱，持久化于 `<dataRoot>/UnifiedExperiments/<projectId>.v2.json`（原子写入 + 路径越界防护 + 主窗口 `senderFrame` IPC 鉴权）。
   - 提供幂等 `migrateLegacyProjectData(projectId)` 迁移器，自动将历史 `ReactionStore` 与 `HplcStore` 批次无损映射为 v2 关联实体，且原磁盘历史文件保持 100% 原样可读。
2. **Experiment 多智能体总控（`src/core/agents/`、`src/skills/explore/experiment/`）**：
   - 按需智能拆解研究任务（绝不机械调用全部智能体）：例如针对「帮我研究 HMF 到 DFF 的选择性氧化」自动规划 `Literature -> Design [HITL 人工审核关卡] -> Result Synthesis`；当项目已有 HPLC 定量数据时自动衔接 `Spectrum -> Optimization [HITL 审核] -> Separate -> Result Synthesis`。
   - 全程通过 `StructuredAgentBus` 交换经 Schema 校验的结构化 JSON 消息（拒绝纯自然语言拼接），保留每一步的 JSON 输入、JSON 输出、耗时、重试次数与 `SkillProvenance` 溯源链，并完整支持 `Pending` / `Running` / `Waiting for Approval` / `Paused` / `Completed` / `Failed` 状态恢复与单节点无损重试。
   - 同时向主对话与右侧 AI 助手开放 `/experiment`、`/design`、`/separate`、`/spectrum`、`/optimization` 斜杠命令与跨模块工具接口。

---

## 第八阶段：全量单元/集成测试与 Windows Electron 桌面实机验收

- **静态类型检查**：`npm run typecheck`（`tsconfig.json` + `tsconfig.main.json`）**0 错误**。
- **全量自动化测试套件**：`npm test`（Vitest）**96 个测试文件通过（669 项测试全部通过，0 失败）**，覆盖 `SkillRegistry`、路由恢复与 `/hplc` 重定向、11 阶段 `Spectrum` 管线、`Design` 五大 DoE 算法、`Separate` SMILES/TLC $R_f$ 计算、`Optimization` GP/q-EHVI/Pareto 与 `BoPythonBridge` Python 子进程隔离、`UnifiedExperimentStore` `v1 -> v2` 迁移及 `ExperimentOrchestrator` 状态机与失败恢复。
- **Windows Electron 实机端到端桌面验收（`scripts/unified-skills-smoke.mjs`）**：启动真实构建产物（`dist-electron/electron/main.js` + `dist/index.html`），实机跑通三级侧边栏折叠/展开/无截断溢出检查、页面刷新高亮恢复、`/hplc -> /spectrum/hplc` 隐藏重定向、HPLC 批次导入与 CSV/Excel 导出、`v1 -> v2` 历史批次无损迁移、MOCCA2 色谱积分推送、`Design` -> `Separate` -> `Optimization`（本机 Python 3.13 `scipy` + `torch` 子进程寻优与人工批准）及 `Experiment` 多智能体 HITL 审批完结全链路，0 未捕获控制台异常。
