# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

illuminate 是面向实验与科研工作流的 Windows 桌面应用。可以从对话提出问题，用技能查文献、处理文件、分析实验数据，或打开对应工作区继续操作。

## 功能与六类二级模块化架构

左侧导航与模块化代码（`src/renderer/modules/<level1>/<level2>/`）统一组织为六个一级目录，其中 **`Literature`** 与 **`Preview`** 紧邻排列；所有功能工作区右侧均常驻可收起（`Ctrl+\`）、可拖动调整宽度的 **AI 助手侧栏**，并向自然语言全面开放全部模块工具接口：

- **项目（`/project`）**：包含 **默认工作区**、用户自定义独立项目工作区与 **创建项目**。每个项目均可 **关联本地磁盘文件夹**、实时浏览本地目录与预览文件、关联文献文件夹并统一管理实验资料与笔记。
- **探索**：`Research`（`/research` 多智能体科研调研）、`Draw`（`/draw` Reactio Draw 二维结构与反应式绘制、CDX/CDXML 导入导出）、`Model`（`/model` 三维原子与晶体建模），工作区内顶栏可随时切换所属项目。
- **数据**：`Data`（`/data` 数据统计与回归）、`Spectrum`（`/spectrum` 谱图寻峰、积分与智能体解读）、`Structure`（`/structure` 分子结构、轨迹与集体变量，兼容 `/molecule`）、`Wavefunction`（`/wavefunction` 三维波函数与体数据积分）、`HPLC`（`/hplc` 液相批次解析与自然语言趋势曲线）。
- **Literature（`/literature`）**：以开源 CLI 引擎 [PaperSearch](https://github.com/dr-dumpling/PaperSearch)（`v0.9.1`）为受控底层工具的原生学术文献平台，包含 **Search**（20+ 数据库与知网检索、DeepSeek 自然语言规划、DOI 权威核验与去重）、**Full Text**（正文片段检索与摘要/全文三态区分）、**Metrics**（IF / JCR / 中科院分区 / 新锐分区对比）、**Citations**（参考文献与施引追踪及真实引文网络可视化）、**Downloads**（开放获取全文与 Supporting Information 补充材料下载、复旦大学 CARSI 等高校订阅配置、队列管理）、**Zotero**（本地文献库协同、查重、缺失 PDF 补全及写入前 `dryRun` 授权预览）和专属 **Literature Settings**。详见 [Literature & PaperSearch 集成指南](docs/LITERATURE_PAPERSEARCH.md)。
- **Preview（`/preview`）**：紧邻 `Literature` 的一级阅读与知识分析模块，100% 完整承接原 Literature 模块全部功能——**PDF 阅读器**（高亮批注、书签、收藏、带批注导出、拖放导入及 **正文 PDF ↔ 补充材料 SI 一键切换**）、**文献文件夹与项目关联**、跨文件夹多文献 **知识网络（概念图谱与引用脉络）**、DOCX 与离线 OCR 技能及右侧论文 AI 导读与笔记。
- **终端（`/terminal`）**：单击直达，支持 **PowerShell**、**CMD** 与 **SSH / SFTP** 快速切换，自动继承项目关联本地目录作为工作目录，并支持右侧 AI 助手实时在终端内执行命令与解读输出。

### HPLC 数据分析

- **RAR / ZIP 一步处理**。把 2024、2025 的 RAR、ZIP（也支持 7z 和文件夹）整包拖进 **HPLC Analyzer** 或对话，自动解包、逐份解析 PDF、识别二苯甲酮光反应体系并套用内置校准曲线与反应参数，不需要先手动建曲线。
- **内置多层表头统计表**。按二苯甲醇、二苯甲酮、四苯基乙二醇分组的统计表，与实验室 Excel 模板一致，可加载本地参考工作簿，并导出同样结构的 Excel。
- **每份 PDF 的统计与色谱分析**。**单PDF统计** 给出重构色谱图、保留时间偏差、理论塔板数、分离度、物料衡算闭合度和组内 Z 分数，并自动提示编号错位、溶剂挥发和离群样品。
- **DeepSeek 自然语言生成曲线**。直接说「生成二苯甲醇的产率随各个 pdf 编号的曲线」，应用只把数值摘要发给 DeepSeek，曲线由本地按真实数据计算；离线时自动改用本地解析。
- **`/hplc` 对话技能**。在对话里拖入压缩包，即可得到批次概况、统计表预览和曲线，并一键打开完整工作区。

详见 [HPLC Analyzer](docs/HPLC_Analyzer/README.md)。

## Download

Windows x64 用户可在 [发行版页面](https://github.com/TachibanaIcemoon/illuminate/releases) 下载软件。

- **Windows Installer**。从 [v0.2.0-alpha](https://github.com/TachibanaIcemoon/illuminate/releases/tag/v0.2.0-alpha) 下载 `illuminate-Setup-0.2.0.exe` 并运行。卸载入口在 Windows 的已安装应用中。
- **Windows Portable**。从同一个发行页下载 `illuminate-Portable-0.2.0.zip`，完整解压后打开 `illuminate.exe`。
- **Latest Release**。正式版通过 [最新版入口](https://github.com/TachibanaIcemoon/illuminate/releases/latest) 下载。Alpha 和 Beta 见发行版列表。

两种包随附 Electron、Python Worker 和科学计算运行时。使用者可直接运行，资料默认保存在当前 Windows 用户的 `%APPDATA%\illuminate`。发行页的 `SHA256SUMS.txt` 用于核对下载文件。

从 v0.1.0-alpha 升级时，请手动安装一次新版。免安装用户完整解压新版到单独目录再启动。v0.2.0-alpha 起，可在 **帮助 → 检查更新** 下载新版并在确认后重启。

在 **设置 → AI 模型** 配置 DeepSeek（默认模型 `deepseek-chat`）或其他已支持的服务商，并用 **测试连接** 验证。API Key 保存在操作系统加密的本地凭据库中。

## 从源码运行

需要 Windows x64、Node.js 24.x 和 npm。

```powershell
git clone https://github.com/TachibanaIcemoon/illuminate.git
cd illuminate
npm ci
npm start
```

`npm start` 先构建并执行单元测试，再启动 Electron。`npm run dev` 启动开发窗口，`npm run preview:web` 在构建后启动本地 HPLC 网页。Windows 对外打包和标签发布步骤见 [开发、科学运行时与发布](docs/repository.md)。

## 架构与开发

Electron 主进程负责本地文件、凭据、分析任务和科学计算进程。React、TypeScript 和 Vite 提供界面。受限的 preload 在进程之间传递数据。Python Worker 管理原子建模，Multiwfn 和 Bader 为可选计算引擎。相关运行时的准备方式见[开发与打包](docs/repository.md)。

- [使用说明](docs/USER_GUIDE.md) · [Literature & PaperSearch 指南](docs/LITERATURE_PAPERSEARCH.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md)
- [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
