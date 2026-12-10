# Literature & Preview 文献平台指南（PaperSearch 集成、配置与合规矩阵）

Illuminate 将学术文献全生命周期清晰划分为两个紧邻的一级功能模块：

- **`Literature`（`/literature`）**：以独立开源命令行引擎 **[PaperSearch](https://github.com/dr-dumpling/PaperSearch)**（经实测锁定版本 `v0.9.1`，Git commit `9f51ddc439790b7e1d074da55a1602d4b28c77de`）为受控底层工具的原生学术文献检索、全文获取与文献管理平台，包含 **Search**、**Full Text**、**Metrics**、**Citations**、**Downloads**、**Zotero** 六大子模块与专属 **Literature Settings**。
- **`Preview`（`/preview`）**：100% 完整承接原 Literature 模块的所有已有功能——本地 PDF 阅读器（缩放、适应页宽、旋转、文本选择、高亮批注、书签、收藏、带批注 PDF 导出、拖放导入）、文献文件夹与多项目关联、跨文件夹多文献 **知识网络（概念图谱与引用脉络）**、DOCX 与离线 OCR 技能，以及右侧论文 AI 导读（概览/思维导图/批判性审稿/概念/图表/笔记/问答），并新增 **正文 PDF ↔ 补充材料 (SI) PDF 一键切换顶栏**。

---

## 一、许可证隔离与安全架构（AGPL-3.0 合规边界）

1. **进程外独立 CLI 调用边界**：
   - PaperSearch 采用 **`AGPL-3.0-only`** 许可证，而 Illuminate 为保留权利的独立桌面软件（`"private": true`）。
   - Illuminate **不包含、不修改、不静态链接、也不随安装包捆绑分发** PaperSearch 的任何源代码或二进制产物。
   - 用户在本机通过 `npm install -g papersearch` 独立安装 PaperSearch 后，Illuminate 主进程通过 `electron/paper-search-adapter.ts` 以 `child_process.spawn(..., { shell: false })` 进程外方式受控调用官方 CLI，通过临时 UTF-8 JSON 参数文件（`--json-args @<temp.json>`）传递结构化参数并在 `finally` 块即时销毁。
2. **受控主进程安全防护**：
   - 所有 `literature:*` IPC 通道均强制校验 `event.sender === mainWindow.webContents && event.senderFrame === event.sender.mainFrame`。
   - 所有配置键名与设置页面均经白名单校验；API Key、Token 与代理凭据在日志缓冲与界面展示中自动掩码脱敏，**严禁将任何账号、密码、Cookie、API Key 或学校认证凭证写入仓库**。
3. **学校与出版社访问合规**：
   - 严格遵守高校图书馆、出版社及中国知网（CNKI）的合理使用规定；知网检索与下载强制单并发串行执行（禁止并发抓取）；学校 CARSI / 机构认证仅在用户可见的外部系统浏览器中由本人交互登录，**绝不绕过访问控制、验证码（CAPTCHA）或下载速率限制**。

---

## 二、安装与环境配置说明

### 1. 安装 PaperSearch CLI（必选）

需要本机已安装 **Node.js ≥ 20**（Illuminate 开发环境推荐 Node.js 24.x）：

```powershell
npm install -g papersearch@0.9.1
paper-search --version
paper-search doctor --pretty
```

- Windows 下全局安装路径通常位于 `%APPDATA%\npm\paper-search.cmd`（底层入口 `%APPDATA%\npm\node_modules\papersearch\dist\cli.js`）。
- 打开 Illuminate → 左侧 **`Literature`** → **`Settings`**，系统会自动检测 CLI 版本、Node 运行时与配置文件状态；也可在界面内点击 **安装 / 更新 PaperSearch** 或手动指定自定义 `cli.js` / 可执行文件路径。

### 2. 配置 API Key 与免费高速通道（按需配置）

在 **`Literature → Settings → API Key 配置与连接测试`** 中按需填写并点击 **测试连接**（未配置的功能会在对应子模块顶部醒目标注配置要求）：

| 配置键名 | 适用功能模块 | 是否必填 | 说明 |
| --- | --- | --- | --- |
| `CROSSREF_MAILTO` | Search / Citations / DOI 核验 | 推荐（免注册） | 填写常用邮箱即可进入 Crossref Polite Pool 高速通道 |
| `PAPER_SEARCH_UNPAYWALL_EMAIL` | Downloads（合法 OA 全文发现） | 推荐（免注册） | 填写联系邮箱即可开启 Unpaywall 全球开放获取 PDF 通道 |
| `SEMANTIC_SCHOLAR_API_KEY` | **Full Text**（正文片段检索）/ Citations | **Full Text 必填** | 未配置时 Full Text 页签会明确提示配置引导 |
| `EASYSCHOLAR_KEY` | **Metrics**（IF / JCR / 中科院分区 / 新锐分区） | **Metrics 必填** | 未配置时 Metrics 页签仍展示 OpenAlex/Crossref 真实被引数并提示配置引导 |
| `PUBMED_API_KEY` | Search / Downloads（PMC OA 全文与 SI） | 可选 | 提升 NCBI PubMed / PMC E-utilities 并发速率配额 |
| `ELSEVIER_API_KEY` / `ELSEVIER_INSTTOKEN` | Search（ScienceDirect / Scopus）/ Downloads | 订阅库可选 | 用于 Elsevier 官方 TDM API 检索与全文获取 |
| `WILEY_TDM_TOKEN` | Downloads（Wiley 期刊全文） | 订阅库可选 | 用于 Wiley 官方 TDM 全文下载 |
| `SPRINGER_API_KEY` / `SPRINGER_OPENACCESS_API_KEY` | Search（Springer Nature）/ OA 下载 | 可选 | 用于 Springer / Nature 期刊元数据与 OA 接口 |
| `WOS_API_KEY` / `IEEE_API_KEY` / `CORE_API_KEY` / `OPENAIRE_API_KEY` | Search 扩展数据源 | 可选 | 解锁 Web of Science Starter、IEEE Xplore 等对应数据库 |

### 3. 桌面扩展与复旦大学 CARSI 学校订阅配置（可选）

对于需要高校图书馆订阅权限的非开放获取论文、出版社补充材料（SI）及知网浏览器协同功能，需安装 PaperSearch 官方桌面扩展（`paper-search-school`）：

1. 在 **`Literature → Settings → 桌面扩展与学校机构认证`** 点击 **安装桌面扩展**（等价于执行 `paper-search school install`）。
2. 点击 **一键填入复旦大学 CARSI 配置**（或检索全国 CARSI 联盟高校名录选择所属院校），点击 **保存并应用学校配置**（底层调用 `paper-search school setup "复旦大学" --also "Fudan University" --carsi`）。
3. 输入一篇学校已订阅期刊的 DOI，点击 **测试学校登录**：系统将拉起外部可见浏览器跳转至复旦大学统一身份认证（UIS / CARSI）页面，由用户本人完成登录授权。

> **免扩展开放获取 SI 自动发现**：即使未安装 `paper-search-school` 桌面扩展，Illuminate 的 `PaperSearchAdapter` 也已原生接入 **NCBI PMC E-utilities 官方 XML** 与 **Springer Nature Open-Access 静态补充材料通道**，对 `Nature Communications` 等开放获取论文可直接探测并下载官方 PDF / 数据补充材料（SI）并自动关联至 `Preview` 阅读器。

### 4. Zotero 本地协同配置（可选）

1. 本机安装并启动 **Zotero 7 / Zotero 10+** 桌面客户端，在 Zotero 首选项中确认开启本地通信接口（`Allow other applications on this computer to communicate with Zotero`）。
2. 在 **`Literature → Zotero`** 点击 **检测状态** 或 **请求 Zotero 写入授权**（`paper-search zotero allow`）。
3. **强制写入前预览与授权**：所有向 Zotero 归档文献/SI 附件（`save`）或修改分类/标签/字段（`edit`）的操作，均会先以 `dryRun: true` 生成变更清单并弹出确认对话框，必须获得用户点击确认授权（签发一次性 `approvalToken`）后才会执行实际写入。

---

## 三、PaperSearch `v0.9.1`（`9f51ddc439790b7e1d074da55a1602d4b28c77de`）完整功能支持矩阵

经 `paper-search tools --pretty` 与源码逐项核验，PaperSearch `v0.9.1` 共暴露 **44 个工具**（含 `download_batch`、`zotero_items` 及 `doctor`、`status`、`diagnostics`、`config`、`school`、`zotero`、`failures` 管理子命令），在 Illuminate 中的映射关系如下：

| 类别 | PaperSearch 官方工具 / CLI 命令 | Illuminate 对应位置与封装方式 | 状态 |
| --- | --- | --- | --- |
| **综合多源检索** | `search_papers`（支持 20+ 数据源路由、年份、排序与自动去重） | `Literature → Search`（综合关键词 / 自然语言 / 标题 / 作者模式）& AI 工具 `papersearch_search` | 已完整集成 |
| **单库精确检索（20 个平台工具）** | `search_arxiv`, `search_pubmed`, `search_biorxiv`, `search_medrxiv`, `search_iacr`, `search_semantic`, `search_crossref`, `search_openalex`, `search_dblp`, `search_hal`, `search_pmc`, `search_europepmc`, `search_core`, `search_openaire`, `search_sciencedirect`, `search_scopus`, `search_wos`, `search_ieee`, `search_springer`, `search_google_scholar` | `Literature → Search` 21 数据源选择器（通过 `--sources` 受控路由至各底层检索器，标注免 Key / Key 就绪状态） | 已完整集成 |
| **中国知网检索** | `search_cnki`（需桌面扩展，含期刊/博硕学位/会议/报纸筛选） | `Literature → Search`（`中国知网 CNKI` 专属合规模式，强制单并发串行） | 已完整集成 |
| **DOI 精确获取与核验** | `get_paper_by_doi`（`platform: "all"` 跨库交叉聚合核验） | `Literature → Search`（`DOI 精确检索/核验` 模式、`核验 DOI` 批量核验、详情抽屉内联核验）& AI 工具 `papersearch_verify_doi` | 已完整集成 |
| **预印本下载（5 个工具）** | `download_arxiv`, `download_biorxiv`, `download_medrxiv`, `download_iacr`, `download_chemrxiv` | `Literature → Downloads`（通过多阶段全文下载队列与预印本识别自动调用） | 已完整集成 |
| **开放获取与订阅全文下载（9 个工具）** | `download_paper`, `download_pmc`, `download_semantic`, `download_hal`, `download_core`, `download_openaire`, `download_springer`, `download_cnki`, `download_with_fallback`（5 阶段漏斗 + `supplements: true`） | `Literature → Downloads` 任务队列（实时展示 5 阶段下载漏斗、5 类故障诊断、取消/重试、PMC/Springer OA SI 自动补全与本地 SI 关联）& AI 工具 `papersearch_download` | 已完整集成 |
| **平台全文直读（4 个工具）** | `read_arxiv_paper`, `read_biorxiv_paper`, `read_medrxiv_paper`, `read_iacr_paper` | 下载 PDF 后一键 **`Open in Preview`**，由 Illuminate 原生 `Preview`（`PdfReader` + 右侧论文 AI 导读/问答/高亮/笔记）提供更完整的统一全文精读体验 | 原生增强承接 |
| **正文语义片段检索** | `search_semantic_snippets` | `Literature → Full Text`（明确以三色徽章区分 `正文片段` / `摘要片段` / `已下载完整论文`，附原文引用与跳转）& AI 工具 `papersearch_fulltext_snippets` | 已完整集成 |
| **参考文献与施引追踪** | `get_paper_references`（保留 Crossref 原始编号）、`get_paper_citations` | `Literature → Citations`（多跳面包屑追踪、真实引文交互式 SVG 网络可视化、一键跳回 Search）& AI 工具 `papersearch_citations` | 已完整集成 |
| **期刊指标查询** | `get_journal_metrics`（IF、5Y-IF、JCR、中科院升级版/基础版/Top、新锐分区 `xr`、预警与中文核心） | `Literature → Metrics`（单刊/多刊横向条形图与完整指标对比表，明确标注 EasyScholar / OpenAlex 数据来源及年份）& AI 工具 `papersearch_metrics` | 已完整集成 |
| **平台能力与诊断** | `get_platform_status` + CLI `doctor`, `status`, `diagnostics`, `config`, `update`, `failures` | `Literature → Settings`（CLI 检测、版本升级、API Key 掩码管理与在线测试、21 数据源状态矩阵、脱敏运行日志与失败诊断报告） | 已完整集成 |
| **学校机构认证** | CLI `school status`, `school list`, `school setup`, `school login`, `school enable`, `school install` | `Literature → Settings` & `Downloads`（含 **一键填入复旦大学 CARSI 配置**、全国 CARSI 高校检索与外部浏览器本人登录测试） | 已完整集成 |
| **Zotero 本地文献库协同** | CLI `zotero`, `zotero open`, `zotero allow`, `zotero collections`, `zotero tags`, `zotero items`, `zotero item`, `zotero duplicates`, `zotero export`, `zotero save --dry-run`, `zotero edit --dry-run` | `Literature → Zotero`（安装/版本检测、本地库浏览、缺失 PDF 检查与一键补全、查重、分类/标签管理、BibTeX/RIS/CSL-JSON/APA 导出、强制 `dryRun` 变更预览与用户授权确认） | 已完整集成 |

---

## 四、`Literature` ↔ `Preview` 联动与零重复存储机制

1. **统一文献数据模型（`UnifiedLiteratureRecord`）**：
   - 持久化于 `%APPDATA%\illuminate\Literature\literature-hub.v1.json`，完整记录唯一 ID、规范化 DOI、PMID/PMCID/arXiv/CNKI 标识、标题、作者、期刊、年份、摘要、多数据源 provenance、核验状态、期刊指标、本地主论文 `pdfPath`（含 SHA-256 摘要）、`supplements` 补充材料清单及已关联的 `previewPaperId` / `previewSupplementPaperIds`。
2. **`Open in Preview` 零重复入库**：
   - 在 `Search` 结果卡片、右侧文献详情抽屉与 `Downloads` 任务/档案列表中点击 **`Open in Preview`** 时，`LiteratureStore.openInPreview` 会依次按 `previewPaperId`、规范化 `doi` 与文件 **SHA-256 内容哈希** 检查 `Preview`（`library.json`）现有文献，**绝不产生重复下载或重复存储**。
   - 若同一篇论文已下载 PDF 格式的 Supporting Information（SI），系统会自动将其以 `attachmentRole: "supplement"` 及 `parentPaperId` 关联入库，并在 `Preview` 阅读器顶部呈现 **`正文 PDF` ↔ `补充材料 (SI) PDF`** 一键切换栏，同时在右侧 AI 侧栏与跨文件夹知识网络中保持完整兼容。
