# illuminate

<img src="public/brand/illuminate.png" alt="illuminate 四角星标志" width="72">

**Intelligent Laboratory Research Platform**

illuminate 是面向实验与科研工作流的 Windows 桌面应用。可以从对话提出问题，用技能查文献、处理文件、分析实验数据，或打开对应工作区继续操作。

## 功能

- **对话和研究**。输入 `/` 选择技能，使用 `/research` 发起多角色调研，在研究记录中查看运行状态、资料来源和报告。`/hplc` 和 `/terminal` 分别用于液相数据和远程主机。
- **文献和知识网络**。阅读 PDF、整理引用、关联项目资料，识别扫描件文字和读取 DOCX 正文。侧栏可直接进入 **文献库** 和知识网络。
- **反应研究**。在 **反应研究** 中设计化学空间与实验批次，录入 UPLC 结果，用高斯过程贝叶斯优化推荐下一轮条件，并保留人工审核记录。
- **分子、三维建模与波函数**。使用 Reactio Draw 编辑分子和反应式，导入或导出 CDX/CDXML，在三维建模中手动搭建和分析结构（Python 建模运行时为可选组件，缺失时手动编辑和文件导入仍可用），并用波函数工作区处理体数据。
- **终端**。在桌面应用中打开本地终端，或通过 SSH 和 SFTP 操作已授权的远程主机。

### HPLC 数据分析

- **RAR / ZIP 一步处理**。把 2024、2025 的 RAR、ZIP（也支持 7z 和文件夹）整包拖进 **HPLC Analyzer** 或对话，自动解包、逐份解析 PDF、识别二苯甲酮光反应体系并套用内置校准曲线与反应参数，不需要先手动建曲线。
- **内置多层表头统计表**。按二苯甲醇、二苯甲酮、四苯基乙二醇分组的统计表，与实验室 Excel 模板一致，附带 2024 与 2025 参考工作簿，可导出同样结构的 Excel。
- **每份 PDF 的统计与色谱分析**。**单PDF统计** 给出重构色谱图、保留时间偏差、理论塔板数、分离度、物料衡算闭合度和组内 Z 分数，并自动提示编号错位、溶剂挥发和离群样品。
- **DeepSeek 自然语言生成曲线**。直接说「生成二苯甲醇的产率随各个 pdf 编号的曲线」，应用只把数值摘要发给 DeepSeek，曲线由本地按真实数据计算；离线时自动改用本地解析。
- **`/hplc` 对话技能**。在对话里拖入压缩包，即可得到批次概况、统计表预览和曲线，并一键打开完整工作区。

详见 [HPLC Analyzer](docs/HPLC_Analyzer/README.md)。

## Windows x64

使用已取得的 Windows 安装程序，或完整解压免安装目录后运行 `win-unpacked/illuminate.exe`。安装版和免安装版默认使用当前 Windows 用户的 `%APPDATA%\illuminate`。

在 **设置 → AI 模型** 配置 DeepSeek（默认模型 `deepseek-chat`）或其他已支持的服务商，并用 **测试连接** 验证。API Key 保存在操作系统加密的本地凭据库中。

## 从源码运行

需要 Windows x64、Node.js 24.x 和 npm。

```powershell
git clone https://github.com/TachibanaIcemoon/illuminate.git
cd illuminate
npm ci
npm start
```

`npm start` 先构建并执行单元测试，再启动 Electron。`npm run dev` 启动开发窗口，`npm run dist:win` 将同版本的安装包和免安装版写入 `release/v<版本号>`。网页 HPLC 可在构建后用 `npm run preview:web` 启动。

## 架构与开发

Electron 主进程负责本地文件、凭据、分析任务和科学计算进程。React、TypeScript 和 Vite 提供界面。受限的 preload 在进程之间传递数据。Python Worker 管理原子建模，Multiwfn 和 Bader 为可选计算引擎。相关运行时的准备方式见[开发与打包](docs/repository.md)。

- [使用说明](docs/USER_GUIDE.md) · [HPLC Analyzer](docs/HPLC_Analyzer/README.md)
- [技术架构](docs/ARCHITECTURE.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md)
- [第三方许可与组件来源](THIRD_PARTY_NOTICES.md)

应用源码权利由作者保留。第三方组件依各自的许可和版权声明分发。
