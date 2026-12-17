# Literature & Preview 文献平台指南（PaperSearch 集成、配置与合规矩阵）

## 学校登录与项目归档

### 保存学校账号

复旦大学预设通过 [WebVPN 统一认证入口](https://webvpn.fudan.edu.cn/login?cas_login=true) 进入 UIS，返回后才使用门户的资源访问功能。请核对学校域名。程序不会向 WebVPN 本地账号页填写或提交密码。

升级前已经绑定右侧本地登录页的账号将显示「待改绑」。可选择「手动统一认证」，或确认地址为 `https://id.fudan.edu.cn/authserver/login` 后点「确认改绑到复旦 UIS」。只有确认改绑时才更新加密记录，保留原启用状态并关闭自动提交。再点「立即登录」核对信息并亲自完成学校验证。若页面提示凭据错误或剩余次数有限，请停止重试，联系学校核对账号状态。

1. 点击「设置 → 学校账号」，或在文献页点「学校账号」。使用本人有权使用的账号。公用电脑建议选择下方的手动登录方式。
2. 复旦大学用户可先核对 [WebVPN 官网](https://webvpn.fudan.edu.cn/) 和登录地址。其他学校可选择 CARSI 或「其他学校或图书馆」。点「从官网选择」，到达真正的账号密码输入页后，在窗口上方点「选择当前登录页」。只会保留 HTTPS 地址中的域名、端口和路径。
3. 核对绑定地址后输入账号、密码，点「保存并启用」。保存和启动软件不会提交凭据。可点击「立即登录」，也可直接提交一批论文。关闭「在兼容的登录页自动提交一次」后，软件只填入账号和密码，由本人提交。
4. 在「全文与 SI」粘贴 DOI，点击「通过学校批量下载」。也可在对话中说“下载以上全部论文到当前项目”。在文献页取消勾选「使用保存的学校账号」或「使用学校会话」可改用公开渠道。
5. 程序只向已绑定的登录页面填入凭据。若出现选校、扫码、动态口令、验证码或新的登录页面，请在独立窗口自行确认，完成后如未自动返回，点「完成登录，返回 illuminate」。不同数据库可能需要单独授权。

**全文访问**　复旦预设会尝试通过学校 WebVPN 的「快速跳转」打开 DOI。其他学校提供同类入口时，也可在账号页展开「全文访问」启用。校方提供的代理模板优先。如果门户没有兼容的跳转控件，应用会尝试普通 DOI 链接。参见[复旦大学 WebVPN 使用指南](https://icampus.fudan.edu.cn/42/23/c33377a410147/page.htm)。

**学校访问范围**　学校网站的会话不一定覆盖 DOI 跳转到的出版商。若提示访问受限，可点「机构授权后重试」并在出版商页面选择本校。请遵循[复旦图书馆校外访问说明](https://library.fudan.edu.cn/118/list.htm)或所在学校的使用规定。

**保存与清除**　使用 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) 的 Windows 加密存储。默认在当前用户的应用资料目录保存一份加密的学校账号记录，登录页的临时会话随应用退出清除。学校密码不进入项目、聊天或模型请求。加密保护与当前 Windows 用户相关，请注意同一用户下其他程序的权限。「停用并退出」保留加密账号，「删除保存的账号」清除凭据与会话，两者均保留已下载的论文。

### 手动登录

1. 确认顶栏项目。已关联工作文件夹的项目会将正文写入该文件夹的「论文」子目录，未关联的项目使用程序的项目归档。项目页可直接打开论文或定位文件。
2. 进入「工具箱 → 文献检索」，点「登录学校」。在「全文与 SI」也可以先按行粘贴 DOI，再点「登录学校并批量下载」。学校通道可独立于 PaperSearch 扩展使用。
3. 选择学校指定的入口，或输入学校图书馆公布的 HTTPS 地址。可参考 [CARSI 访问说明](https://www.carsi.edu.cn/faq.html) 和[复旦大学图书馆校外访问说明](https://library.fudan.edu.cn/15/list.htm)。如果学校提供正式代理链接模板，再填写高级选项。模板内 `{url}` 代表编码后的 DOI 链接，`{doi}` 代表编码后的 DOI。请勿填入密码、一次性票据或登录后的跳转地址。
4. 在独立窗口核对标题栏域名，使用学校网页完成本人登录和验证，再点左上角「完成登录，返回 illuminate」。应用保存入口设置，登录会话临时保存在独立 Chromium 分区，退出或点「管理登录 → 清除会话」即可清除。
5. 在检索结果或对话里选择文献，也可对刚才的文献列表说“用学校账号下载第 1、2 篇到当前项目”。已请求登录后下载的任务会继续排队。若想只查文献，可直接说“只查文献，不设计实验”。

队列逐篇检查访问权限和文件内容。学校网站登录成功不代表每家出版社都已授权。个别平台需点「机构授权后重试」并在出版商页面确认学校身份。需要人工验证、没有权限、网站限速或没有直接 PDF 入口时，请按该条提示处理。只在学校许可范围内使用批量下载。补充材料、知网和专业检索源仍有各自的接入条件。

## 内置五源与阅读库

未检测到 PaperSearch 时，应用直接使用内置检索。已安装 PaperSearch 时，在文献页右上角切换到「内置五源」。打开「检索源」可以选择 OpenAlex、Europe PMC、PubMed、arXiv、Crossref。检索词直接发送到所选公开服务。部分来源超时或限速时，其余结果照常显示。未查到匹配 DOI 和服务请求失败会分别报告。核验 DOI 不代表取得全文授权。

内置片段检索按题名和摘要标注。正文片段需要切换到 PaperSearch 并配置相应服务。引文网络优先使用 OpenAlex，回退到 Crossref 时可能只有参考文献和被引总数。

从文献页的「下载至」下拉框选择目标项目可保留当前工作区。启用「同步到阅读库」后，下载完成的正文 PDF 会自动加入阅读库，优先使用项目已关联的文献文件夹。相同 PDF 复用阅读记录，保留原有笔记与归类。关闭同步只影响之后加入队列的任务。若自动入库失败，项目 PDF 会保留，可点「阅读 PDF」重试。

## 文献工具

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

### 1. 安装 PaperSearch CLI（多源检索等扩展功能）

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
