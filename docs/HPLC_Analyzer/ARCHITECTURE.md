# HPLC Analyzer 架构

项目沿用 illuminate 的 Electron 主进程、沙箱化 React 渲染器、TypeScript 和版本锁定方式。模块通过侧栏工作区接入现有桌面应用。

| 层 | 职责 |
| --- | --- |
| `src/renderer/hplc` | 批次导入、报告与 QC、曲线管理、定量和统计。SVG 图表复用现有工作台的 PNG / SVG 导出。 |
| `src/shared/hplc` | ChemStation 峰表解析、统一数据类型、曲线回归、RT 匹配、质量控制和确定性定量。 |
| `electron/hplc-ipc.ts` | 在可信主窗口中提供文件对话框、进度通知、批次操作、原件副本和导出。 |
| `electron/hplc-archive.ts` | 用随附的 7-Zip 列出并解压 RAR / ZIP，核对索引、路径、条目数量及尺寸。 |
| `electron/hplc-reader.ts` | PDF.js 按页拼接嵌入文字。扫描件通过已有的离线 Tesseract 服务识别。SheetJS 读取电子表格。 |
| `electron/hplc-store.ts` | 使用与反应项目一致的原子写入方式，独立保存原件及批次。修改带修订号及前后值。 |
| `electron/hplc-export.ts` | SheetJS 导出 Excel，本地生成 CSV，Chromium 排版 PDF。 |

## 存储

应用数据目录下的 `HPLC/originals` 以 SHA-256 索引原始文件，`HPLC/batches` 以 UUID 存储每批的 JSON。每次导入保存独立批次。同批同内容记录为重复，跨批可共享原件副本。归档内路径连同归档名一起记录。修改曲线、复核样品和参数设置均保存审计记录。原件副本导出回读时校验 SHA-256。导出到同名现有文件时要求换用新路径。

所有批次修改经过队列串行提交。批次修订冲突由主进程拒绝并要求重新读取。`staging` 存放暂时的解压目录，导入结束后清理。

## 运行时依赖

| 组件 | 版本 | 来源 |
| --- | --- | --- |
| Electron / React / TypeScript | 44.9.1 / 19.3.1 / 7.0.2 | illuminate 项目锁文件 |
| PDF.js | 6.4.299 | 项目已有依赖 |
| Tesseract.js 和中英文语言包 | 6.0.1 / 1.0.0 | 项目已有离线 OCR |
| SheetJS CE | 0.20.3 | [SheetJS 官方 Node.js 安装和版本包](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/) |
| 7-Zip Windows x64 | 26.06 | [7-Zip 官方发行包](https://github.com/ip7z/7zip/releases/tag/26.06) |

SheetJS 从官方 CDN 的固定发行归档恢复，包的完整性记录在 `package-lock.json`。7-Zip 由官方 x64 自解压发行包提取，`7z.exe` 与 `7z.dll` 在同一资源目录。发行包 SHA-256 为 `9B697F65ECC2D9B0152F5EE96D72DDE522A7827690349D9307935DACF40F42EC`。

| 7-Zip 随附文件 | SHA-256 |
| --- | --- |
| `7z.exe` | `DC0493429FE28136FCB177A0E77C9875CBB3B0BFF5F2F8EEBA4DF302E98CEF76` |
| `7z.dll` | `500DB9EB17F3C21B729BA41DD02ECFE1823DA05028C7E4BA129084CC74CC364E` |

选择项目已有的 PDF、OCR 和图表实现。HPLC 引擎的计算代码在 TypeScript 中运行，无需单独配置 Python 或 API 密钥。
