# Paper Lookup 自主论文查阅与跨模块实验闭环架构指南（`v0.31.1-alpha` 融合版）

Illuminate 在 **`v0.31.1-alpha` 全窗口启动台（24 应用图标）与边缘浮层导航架构** 之上，将 **论文查阅台（`Literature → 论文查阅台` / `/lookup`）** 与 **连续跨页滚动 PDF 阅读器（`PdfReader` + `ReadingCompanion`）及文献工作台（`ReadingDesk`）** 深度融合，构建了一套**免密钥公开学术接口优先（Public-API-First）**、**严格零幻觉（Zero-Hallucination）**、并与多组分实验设计（`/design`）、条件寻优（`/optimization`）、二维化学绘图（`/draw`）、光谱色谱实测核验（`/spectrum`）、学校 WebVPN 及本地 **Zotero** 无缝联动的科研文献闭环架构（完全不依赖任何已下线的外部 AGPL PaperSearch CLI）。

本文档面向工程研发与科研用户，系统阐述其核心设计哲学、端到端数据流架构图、六大跨模块闭环契约，以及桌面主进程 IPC 与自然语言 AI 工具参考规范。

---

## 一、核心设计哲学（Design Philosophy）

### 1. Public-API-First：七大公开学术接口免密钥并发自主查阅

传统文献工具往往受限于商业 API Key 配置门槛，用户首次打开软件时难以立即检索。`electron/public-paper-lookup.ts` 采用 **Public-API-First** 架构，无需配置任何第三方 API Key 即可开箱并发检索七大权威公开学术数据源（定义于 `src/shared/literature/publicLookupTypes.ts` 中的 `PUBLIC_ACADEMIC_SOURCES`）：

| 数据源 ID (`PublicAcademicSourceID`) | 数据源名称 | 官方公开 HTTPS 端点 | 核心能力与检索配额自适应策略 |
| --- | --- | --- | --- |
| `openalex` | **OpenAlex** | `https://api.openalex.org/works` | 全学科主力题录、`abstract_inverted_index` 倒排摘要还原、OA 全文位置、参考文献图谱（`referenced_works`）及 `/sources` 公开期刊统计指标 |
| `crossref` | **Crossref** | `https://api.crossref.org/works` | 官方 DOI 注册权威元数据（卷/期/页码/ISSN）、撤稿/勘误更新记录（`update-to` / `relation`）及施引参考文献回退链 |
| `europepmc` | **Europe PMC** | `https://www.ebi.ac.uk/europepmc/webservices/rest` | 生物医药与化学交叉文献检索，支持对 Top 4 开放获取 `PMCID` 并发拉取 **JATS `fullTextXML`** 提取实验方法与结果正文段落 |
| `pubmed` | **PubMed (NCBI)** | `https://eutils.ncbi.nlm.nih.gov/entrez/eutils` | 遵循 NCBI 免密钥 `3 RPS` 限制，自动合并为 `<= 2` 次 `esearch` 子查询 + `1` 次批量 `efetch` XML 解析（含结构化摘要与 `Retracted Publication` 标记） |
| `arxiv` | **arXiv** | `https://export.arxiv.org/api/query` | 物理、计算化学、AI4Science 与材料预印本 Atom XML 检索，原生直连预印本公开 PDF |
| `semanticscholar` | **Semantic Scholar** | `https://api.semanticscholar.org/graph/v1/paper/search` | 遵循免密钥单 IP `1 RPS` 速率限制，多路扩展查询自动优选单条核心英文查询合并请求 |
| `dblp` | **DBLP** | `https://dblp.org/search/publ/api` | 计算机科学、机器学习与科学计算会议/期刊权威题录补全 |

**多路检索融合与合法 OA PDF 五级获取漏斗：**

- **多角度查询扩展、跨年预印本合并与化学式归一化去重（`runPublicPaperLookup` / `progressivePublicLookup.ts`）**：单次查阅最多执行 `4` 条大小写/NFKC 去重检索式（用户原始问题 + 确定性中英学术术语扩展或 AI 检索词规划），经 `Promise.allSettled` 隔离单源超时或 `429` 限流；`deduplicateAndFusePublicItems` 与前端渐进流式池共享 Unicode/LaTeX 化学式上下标折叠（`TiO₂` ↔ `TiO2`）及跨年预印本（`arXiv` / `ChemRxiv` / `bioRxiv` / `medRxiv`）↔ 正式发表期刊智能合并（`|Δyear| <= 2` + 第一作者姓氏校验，保留正式期刊 DOI/卷期页码与预印本合法 OA PDF 链接），如实输出四级访问状态（`accessTier`）、OA 具体渠道（`oaChannelLabel`）、分数据源字段贡献（`sourceContributions`）与完整 `PublicSourceTraceEntry[]` 检索审计轨迹（兼容 PRISMA 检索报告与 `GB/T 7714` / `ACS` / `APA` / `BibTeX` / `RIS` / `EndNote .enw` / `CSL-JSON` 导出）。
- **双向引文滚雪球追踪（`runPublicPaperSnowball`）**：支持 `1–8` 篇种子文献同时向前溯源（`references`）与向后追踪（`citations`），优先使用 `OpenAlex` 批量图谱并辅以 `OpenCitations COCI` 与 `Crossref` `message.reference` 容错回退；当种子文献 `>= 2` 篇时自动识别**共被引基石文献（`coCitedFoundations`）**与**共施引前沿进展（`coCitingFrontiers`）**。
- **零任意外链的五级受控 OA PDF 拉取（`fetchPublicPaperPdf`）**：严禁直接请求未经校验的不可信第三方 URL，严格按以下五级验证顺序获取全文 PDF，校验 `%PDF-` 文件头、`%%EOF` 文件尾、64 MB 体积上限与 `realpath` 目录边界，并通过 **DOI + SHA-256 内容哈希** 实现 `Preview` 文献库零重复入库：
  1. `arXiv` 官方预印本通道（`arxivId` / `10.48550/arxiv.*`）；
  2. `NCBI PMC` 开放获取 S3 存储桶（含 MD5 校验）及 `JOSS` 官方通道；
  3. 经 `articleProvider(doi)` 白名单认证的机构与预印本仓储（`ChemRxiv`、`bioRxiv`、`medRxiv`、`Zenodo`、`OSF`、`ResearchSquare`、`TechRxiv` 等）；
  4. `OpenAlex` 索引中命中受信任科学出版商白名单（`pdfOrigins`）的 OA 直链；
  5. `Europe PMC` 官方渲染后端（`ptpmcrender.fcgi?accid=PMC...&blobtype=pdf`）。

---

### 2. 严格零幻觉策略（Zero-Hallucination DOI, Citation & Metric Policy）

科研场景对虚假引文与伪造实验数据零容忍。本架构在**检索层、核验层、指标层、数据提取层与大模型提示层**实施五重硬性约束：

1. **DOI 与题录溯源硬约束**：所有展示或导出的论文标题、作者、年份、期刊、卷期页码与 DOI 必须来自上述公开接口的真实响应或用户本地导入的 PDF 元数据。离线或无命中时工具明确返回空列表与如实提示（`offlineFallback: true`），严禁大模型凭参数记忆编造任何文献或引语。
2. **批量引文幻觉核验与撤稿拦截（`runPublicBibliographyVerification`）**：针对外部文稿或 AI 草稿中的参考文献列表（单次最多 `40` 条，受控并发度 `4`），交叉比对 `Crossref`、`OpenAlex` 与 `PubMed`/`arXiv` 官方注册库，输出四类确定性裁决（`BibliographyVerificationVerdict`）：
   - `verified`（已核验真引文）；
   - `retracted_or_erratum`（官方 `Retracted` 撤稿、撤回 `Withdrawn`、勘误 `Erratum` 或学术关注 `Expression of Concern`，由 `PublicEditorialAlert` 全链路高亮标记）；
   - `metadata_mismatch`（声称标题与官方注册 DOI 标题相似度 `< 0.35` 的“张冠李戴”拼凑幻觉，或年份偏差 `>= 2` 年）；
   - `unverified_not_found`（DOI 未注册或标题在三大公开库均无高置信匹配，标记为疑似幻觉引文）。
3. **期刊公开指标与商业 JIF 严格隔离（`PublicVenueMetrics`）**：主进程通过 `OpenAlex /sources` 批量补全期刊 `2yr_mean_citedness`（两年平均被引率）与 `h_index` 时，类型层强制锁定 `sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）"`。系统绝不将公开被引代理指标冒充为科睿唯安 JIF 或中科院/JCR 分区；若用户查询商业分区且未在 `/literature` 配置 `EASYSCHOLAR_KEY`，AI 必须如实说明指标来源边界。
4. **页码级原文证据锚定（`[p.X]` Provenance）**：本地全文检索（`lookup_paper_passages`）与反应条件抽取（`ExtractedReactionConditionRow`）强制保留 `1-based` PDF 页码标签 `[p.X]` 与原句切片（`evidenceSnippet` / `DetectedMetricEvidence.expression`）。
5. **化学结构与谱学特征零编造**：
   - 化学实体识别（`pdfTableOcsr.ts`）仅输出命中精确化学词典（`exact-dictionary`）或确定性 IUPAC 取代基语法规则（`iupac-rule`）的真实 `SMILES`，未知缩写绝不猜测结构式；
   - 补充材料谱学指纹提取（`siSpectrumFingerprints.ts`）仅解析原文真实存在的 `1H NMR`、`13C NMR`、`HRMS`、`IR`、`HPLC tR` 数值峰位，缺失表征项保持 `undefined`，绝不补齐虚构峰位。

---

### 3. Windows 系统代理感知的隔离网络分区（`illuminate-public-lookup`）

在高校校园网与科研院所 Windows 终端环境中，用户通常依赖系统级代理（WinINET / PAC 脚本 / 校园网客户端）访问国际学术接口，而 Node.js 内置的 `globalThis.fetch`（基于 Undici）默认忽略 Windows 系统代理配置，极易导致公开学术检索静默超时。

为此，`electron/public-paper-lookup.ts` 实现了 `createDesktopPublicFetch` 网络层架构：

- **内存态 Chromium 独立分区路由**：当运行于 Electron 主进程（`process.type === "browser"`）且目标主机非本机回环地址（`localhost` / `127.0.0.1` / `::1`）时，所有公开检索与 OA PDF 下载统一经由 `session.fromPartition("illuminate-public-lookup", { cache: false }).fetch(...)` 发出，原生继承 Windows 系统与校园代理配置，开箱即通。
- **零 Cookie 追踪与缓存隔离**：每次请求强制注入 `credentials: "omit"`、`cache: "no-store"` 与 `bypassCustomProtocolHandlers: true`，不携带任何浏览器会话 Cookie，不落盘持久化网络缓存，亦不触发自定义协议拦截器。
- **HTTPS 协议锁与单跳同域白名单重定向（`fetchVerifiedPublicText`）**：仅允许 `https:` 协议请求，设置 `redirect: "manual"` 手动审查 `301/302/303/307/308` 跳转目标——拒绝任何降级至 `http:`、附带非标端口/凭据或跨出 `allowedRedirectHosts` 白名单的重定向；同时强制执行响应流字节上限（API JSON `4 MB`、JATS XML `3 MB`、PDF `64 MB`）与精细化超时控制（常规源 `10 s`、Europe PMC `6.5 s`、JATS 全文 `4.5 s`、期刊指标 `3.5 s`）。
- **跨环境可测试性回退**：在 Vitest 单元测试、Node 脚本或注入 `overrideFetch` 时自动无缝回退至标准 `fetch`，确保 100% 离线确定性回归测试。

---

## 二、全局数据流与六大跨模块闭环架构（Architecture & Closed Loops）

### 1. 端到端数据流 Mermaid 架构图

```mermaid
flowchart TB
  subgraph SG_APIS["七大免密钥公开学术接口 (HTTPS Public APIs)"]
    API_OA["OpenAlex (/works & /sources)"]
    API_CR["Crossref (/works & DOI Metadata)"]
    API_EPMC["Europe PMC (REST & JATS fullTextXML)"]
    API_PM["PubMed (NCBI E-Utilities esearch/efetch)"]
    API_AX["arXiv (Atom XML & OA PDF)"]
    API_S2["Semantic Scholar (Graph v1 1-RPS Coalesced)"]
    API_DBLP["DBLP (Publication API)"]
  end

  subgraph SG_NET["Electron 主进程受控网络与融合引擎"]
    NET_PART["Chromium 隔离网络分区 (illuminate-public-lookup / Windows 系统代理感知 / 零 Cookie)"]
    CORE_LOOKUP["多源并发融合与核验引擎 (electron/public-paper-lookup.ts)"]
    PDF_FUNNEL["五级验证 OA PDF 获取器 (arXiv / PMC S3 / Repo / OpenAlex / Europe PMC)"]
    UNI_STORE["统一文献库 (LiteratureStore / UnifiedLiteratureRecord / SHA-256 去重)"]
  end

  subgraph SG_CACHE["渲染进程本地全文缓存与查阅中枢"]
    IDB_CACHE["本地持久化 PDF 分页缓存 (IndexedDB: illuminate-pdf-lookup-index-v1 / paperPages)"]
    LOOKUP_WS["论文查阅工作台 (/lookup: PaperLookupWorkspace & paperLookupEngine.ts)"]
    CHAT_TOOLS["开放自然语言 AI 工具链 (6 个零幻觉查阅与闭环工具)"]
  end

  subgraph SG_LOOPS["六大跨模块科研实验闭环 (6 Cross-Module Closed Loops on v0.31.1-alpha)"]
    LOOP_PREVIEW["闭环 1: 连续滚动 PdfReader + ReadingCompanion 双语/表格/OCSR + ReadingDesk 化学排版"]
    LOOP_DRAW["闭环 2: /draw 表格重建与 270+ 化学结构 SMILES 流转 (illuminate:literature-draw-handoff)"]
    LOOP_SPECTRUM["闭环 3: /spectrum SI 核磁/质谱/色谱指纹核验 (illuminate:literature-spectrum-handoff)"]
    LOOP_WATCH["闭环 4: 课题/作者 ORCID/期刊 ISSN 追踪巡检简报 (topicWatchStore.ts)"]
    LOOP_EXP["闭环 5: v0.31.1 多组分 /design 首轮配方因子流转 + /optimization 文献 SOTA 实测对标"]
    LOOP_ZOTERO["闭环 6: 7 格式纯净题录导出 + 本地 Zotero 10 分钟令牌 Dry-Run 增量同步"]
  end

  API_OA --> NET_PART
  API_CR --> NET_PART
  API_EPMC --> NET_PART
  API_PM --> NET_PART
  API_AX --> NET_PART
  API_S2 --> NET_PART
  API_DBLP --> NET_PART

  NET_PART --> CORE_LOOKUP
  NET_PART --> PDF_FUNNEL
  CORE_LOOKUP --> UNI_STORE
  PDF_FUNNEL --> UNI_STORE

  CORE_LOOKUP -->|"literature:public-*"| LOOKUP_WS
  CORE_LOOKUP -->|"literature:public-lookup"| CHAT_TOOLS
  UNI_STORE -->|"Preview library.json (零重复关联)"| IDB_CACHE
  IDB_CACHE -->|"毫秒级 [p.X] 原文切片"| LOOKUP_WS
  IDB_CACHE -->|"本地 PDF 页文本与坐标原子"| LOOP_PREVIEW
  IDB_CACHE -->|"本地论文/SI 缓存页"| CHAT_TOOLS

  LOOKUP_WS --> LOOP_PREVIEW
  LOOKUP_WS --> LOOP_DRAW
  LOOKUP_WS --> LOOP_SPECTRUM
  LOOKUP_WS --> LOOP_WATCH
  LOOKUP_WS --> LOOP_EXP
  LOOKUP_WS --> LOOP_ZOTERO

  LOOP_PREVIEW -->|"化学实体/反应 SMILES"| LOOP_DRAW
  LOOP_PREVIEW -->|"重构筛选表反应条件"| LOOP_EXP

  CHAT_TOOLS --> LOOP_DRAW
  CHAT_TOOLS --> LOOP_SPECTRUM
  CHAT_TOOLS --> LOOP_WATCH
  CHAT_TOOLS --> LOOP_EXP
```

---

### 2. 本地 IndexedDB 分页全文缓存机制

为支持跨数十篇论文与补充材料（SI）的毫秒级原文片段检索与页码溯源，`src/renderer/lookup/paperLookupEngine.ts` 构建了内存 + IndexedDB 双层分页全文缓存：

- **数据库与存储空间**：IndexedDB 数据库名为 `illuminate-pdf-lookup-index-v1`，对象仓库为 `paperPages`，持久化键采用 `${paper.id}::${pageCount}::${filename}`（当 PDF 页数或文件名更新时自动失效重建）。
- **按页精细索引（`IndexedPdfPage`）**：利用 `pdfjs-dist` Web Worker 按 `1-based` 页码提取每页纯文本，冷启动后通过 `hydratePdfPageCacheFromIndexedDB` 直接水合至内存 `pdfPageCache`，避免重复解析大型 PDF/SI 文件。
- **跨源联合片段检索（`searchAcrossPapers`）**：支持双引号精确短语与多词交集检索，联合扫描 PDF 分页正文（`pdf-page`）、AI 导读分析（`analysis`）、用户批注笔记（`notes`）及统一文献库摘要（`literature-record`），所有命中均携带精确 `[p.X]` 页码出处与上下文高亮切片。

---

### 3. 六大跨模块科研闭环详解（定义于 `src/shared/literature/advancedLookupContracts.ts`）

#### 闭环 1：连续跨页滚动 `PdfReader` + `ReadingCompanion` 双语精读与页内表格/OCSR 分屏

`src/renderer/reading/ReadingCompanion.tsx` 与 `src/renderer/reading/translation.ts` 在 `v0.31.1-alpha` 连续滚动版 `PdfReader` 右侧伴读栏提供三种实时随页联动标签页（`双语阅读` / `选段` / `表格/结构`），并在 `ReadingDesk`（`ComparisonPane` / `JointPane` / `ClippingsView`）统一接入 IUPAC 化学式上下标排版（`chemicalFormulaTypography.ts`）：

- **段落对齐双语精读（`mode="bilingual"` / `__bilingual_align__`）**：
  - 基于 PDF 文本原子的二维坐标（`PdfPositionedTextAtom`）识别双栏排版并切分为带语义角色（`title` / `abstract` / `heading` / `experimental` / `results` / `caption` / `body`）的 `AlignedPdfParagraphBlock`；
  - 默认即时提供**离线专业术语词典锚定对译（`offline-glossary-assisted`）**，支持一键调用 `window.illuminate.ai.generate` 升级为 **AI 深度学术精译（`ai-aligned`）**（自动随翻页 `AbortController` 取消过期请求，断网无感回退离线对译）；
  - 自动高亮提取段落内的催化剂、化学物、指标与方法术语胶囊（`AnchoredScientificTerm`）；点击右侧任意译文卡片，即刻通过 `searchAnchorSnippet` 与纵向页位比（`pdfYTopRatio`）反向高亮定位左侧英文 PDF 原文画布。
- **页内多列实验表重构与化学结构识别（`mode="table-ocsr"` / `__table_ocsr__`）**：
  - 扫描当前 PDF 页坐标网格，保留空白单元格列对齐，自动重构反应筛选表（`ReconstructedPdfTable`），支持一键下载带 UTF-8 BOM（`\uFEFF`，兼容 Windows Excel）的 RFC 4180 `.csv` 数据表，或直接把当前页表格反应条件与化学结构分别推送至 `/design` 与 `/draw`。

#### 闭环 2：论文/SI 表格重建与化学结构 OCSR → `/draw` 二维化学绘图

- **核心实现**：`src/shared/literature/pdfTableOcsr.ts`
- **工作原理**：同时支持从 PDF 坐标原子流（`reconstructTablesFromPositionedItems`）或纯文本段落（`reconstructTablesFromPlainText`）重建表头、行列、反应条目（`ReconstructedReactionTableRow`：底物、产物、反应 `reactionSmiles`、催化剂、溶剂、温度、时间、产率、选择性），并通过标准化学词典与 IUPAC 取代基推导识别 `RecognizedChemicalEntity`（标注 `substrate` / `product` / `catalyst` / `ligand` / `solvent` / `reagent` 角色）。
- **跨模块流转**：触发 `illuminate:literature-draw-handoff` 自定义事件（载荷 `LiteratureDrawHandoffPayload`）并路由跳转至 `/draw` 二维化学绘图工作台直接生成可编辑分子或反应式图稿。

#### 闭环 3：SI 谱学指纹提取 → `/spectrum` 实测峰位容差核验

- **核心实现**：`src/shared/literature/siSpectrumFingerprints.ts` & `src/renderer/lookup/LookupSiAndZoteroPanel.tsx`
- **工作原理**：从论文正文或 Supporting Information（SI）实验表征段落中结构化解析化合物真实谱学指纹 `CompoundSpectralFingerprint`：
  - `1H NMR`（核磁频率 MHz、氘代溶剂、化学位移 $\delta$ ppm、裂分多重峰 `multiplicity`、耦合常数 $J$ Hz、积分氢数）；
  - `13C NMR`（频率、溶剂、$\delta$ ppm 峰位序列）；
  - `HRMS`（电离模式、分子式、理论 `calcMz`、实测 `foundMz`、ppm 质量误差）；
  - `IR`（特征波数 $\text{cm}^{-1}$）与 `HPLC tR`（保留时间 `min`、检测波长、手性柱型号、流动相比例与 `% ee` 对映选择性）。
- **实测核验与流转**：`matchFingerprintAgainstMeasuredPeaks` 将文献指纹与用户实测峰列表（`MeasuredPeakComparisonInput[]`）按单位自适应容差逐峰比对，生成匹配率、平均绝对偏差与 `high_match` / `partial_match` / `no_match` 裁决报告（`SpectrumFingerprintMatchReport`），并通过 `illuminate:literature-spectrum-handoff` 事件一键送入 `/spectrum` 光谱与色谱工作台。

#### 闭环 4：课题关键词 / 作者 ORCID / 期刊 ISSN 文献追踪与增量巡检简报

- **核心实现**：`src/renderer/lookup/topicWatchStore.ts` & `src/renderer/lookup/LookupWatchAndSotaPanel.tsx`
- **工作原理**：按项目维度（持久化键 `literature-watch-subscriptions.<projectId>` 与 `literature-watch-digest.<projectId>`，支持 `localStorage` 与纯 Node 内存双模回退）管理三类追踪订阅（`LiteratureWatchKind`）：
  - `topic`（课题关键词与机理方向）；
  - `author`（学者姓名或规范化 `0000-000X-XXXX-XXXX` ORCID）；
  - `journal`（期刊名或规范化 `XXXX-XXXX` ISSN）。
- **增量去重巡检**：执行巡检（默认周期 `168 小时` / 每周，支持手动或对话触发即时巡检）时调用公开学术接口，与已读指纹集 `knownPaperKeys` 差分比对，自动累加 `unreadNewCount` 并生成可直接存档或引用的 Markdown 增量巡检简报（`LiteratureWatchDigest.digestMarkdown`）。

#### 闭环 5：文献反应条件 → `/design` 首轮 DoE 设计 + `/optimization` SOTA 实测对标诊断

- **首轮 DoE 因子流转（`src/shared/literature/designHandoff.ts`）**：从多篇公开检索文献或 PDF 筛选表中抽取催化剂、载量（`mol%`）、溶剂、温度（`°C`）、时间（`h`）、光源波长（`nm`）与产率/选择性证据行，自动归纳连续变量区间与离散因子水平，组装 `DesignPlanRequest` 草稿，经 `illuminate:literature-design-handoff` 事件一键注入 `/design` 生成首轮拉丁超立方/Sobol 实验矩阵与配液 SOP。
- **实测 vs 文献 SOTA 多维对标诊断（`src/shared/literature/sotaBenchmarkDiagnosis.ts`）**：自动读取项目统一科学存储（`Optimization` / `Spectrum` / `Design` / `HPLC`）中的实测最优记录（`MeasuredExperimentPoint`）与文献 `LiteratureSotaPoint` 叠加对标，计算产率差值 `yieldDeltaPercent`，判定所处阶段（`surpassed_sota` 超越文献基准 / `approaching_sota` 逼近基准 / `gap_identified` 存在差距 / `no_measured_data`），给出条件差异归因建议、自动撰写带文献编号的**论文 Discussion 对标草稿段落（`discussionDraftParagraph`）**，并可经 `illuminate:literature-benchmark-handoff` 送入 `/optimization` 辅助贝叶斯寻优空间设定。

#### 闭环 6：本地 Zotero 10 分钟一次性令牌 Dry-Run 双向增量同步

- **核心实现**：`electron/zotero-lookup-sync.ts`
- **安全与容错机制**：
  1. **统一库先行无损入库**：校验 `1–50` 篇勾选文献，清洗 JATS/HTML 标签与控制字符，核验本地已下载 PDF 的存在性与 **SHA-256** 摘要，先行 `upsert` 至 Illuminate `UnifiedLiteratureRecord` 文献库；
  2. **自动语义标签体系**：自动组装用户自定义标签与标准治理标签——`Illuminate-Lookup`、`#已核验DOI`、`#⚠️撤稿预警`（检测到撤稿文献时醒目拦截提示）、`#含实验步骤卡`；
  3. **强制 Dry-Run 预检与 10 分钟一次性授权令牌**：探测本地 Zotero 客户端运行状态与写入权限。若可写，调用 `zoteroPreviewSave` 生成详细变更预览清单，并签发有效期 **10 分钟（`LOOKUP_ZOTERO_APPROVAL_TTL_MS = 600,000 ms`）** 的内存态一次性 `approvalToken`；用户点击确认后调用 `commitLookupZoteroSync`，**先销毁令牌（防重放）**再执行增量题录/PDF 附件写入及实验步骤卡/期刊公开指标子笔记挂载；
  4. **免客户端无损回退包**：无论本机是否安装或启动 Zotero，每次预检均同步生成清洗完备的 **`.ris`** 与 **`CSL-JSON`** 兼容导出包（`fallbackRisExport` / `fallbackCslJsonExport`），确保零阻塞归档。

---

## 三、IPC 通道与开放自然语言 AI 工具参考表

### 1. 主进程 `literature:public-*` 与 `literature:lookup-zotero-*` IPC 参考

所有通道均注册于 `electron/literature-ipc.ts`，底层由 `LiteratureStore`（`electron/literature-store.ts`）编排执行。

> [!IMPORTANT]
> **主进程统一安全边界**：全部 `literature:*` IPC 处理器均前置强制执行 `assertTrustedWindow(event)`（校验 `event.sender === mainWindow.webContents` 且 `event.senderFrame === event.sender.mainFrame`），拒绝任何子 iframe、未授权渲染窗口或畸形参数对象的跨界调用。

| IPC 通道名称 | Preload 方法 (`window.illuminate.literature.*`) | 请求参数类型与关键字段 | 返回类型 | 安全约束与运行机制摘要 |
| --- | --- | --- | --- | --- |
| `literature:public-lookup` | `publicLookup(req)` | `PublicPaperLookupRequest`: `query` (必填字符串), `expandedQueries?` (`<=3` 条扩展词), `sources?` (默认全部 7 源), `limit?` (`1–60`), `yearFrom?`, `yearTo?`, `openAccessOnly?`, `includeFullTextSnippets?`, `includeVenueMetrics?` | `PublicPaperLookupResponse` | 走 `illuminate-public-lookup` 无痕内存网络分区；仅限 HTTPS 与同域白名单单跳重定向；Semantic Scholar (`1 RPS`) 与 PubMed (`3 RPS`) 自动合并限流；单次响应上限 `4 MB`（JATS XML `3 MB`） |
| `literature:public-fetch-pdf` | `publicFetchPdf(req)` | `PublicPaperFetchPdfRequest`: `title` (必填), `doi?`, `arxivId?`, `pmcid?`, `authors?`, `journal?`, `year?`, `openAccessPdfUrl?` (仅作受信任域名 ID 提取提示), `importToPreview?` (默认 `true`), `folderId?` | `PublicPaperFetchPdfResult` | **拒绝请求任意不可信 URL**；严格按 5 级受信任学术源拉取；强制校验 `%PDF-` 头部、`%%EOF` 尾部、`<= 64 MB` 上限与 `realpath` 下载目录防越界；按 DOI + SHA-256 零重复关联 `Preview` |
| `literature:public-snowball` | `publicSnowball(req)` | `PublicPaperSnowballRequest`: `seeds` (`1–8` 篇 `PublicSnowballSeed`，含 `title`/`doi?`/`openAlexId?`/`pmid?`/`arxivId?`), `limitPerDirection?` (`1–40`，默认 `12`) | `PublicPaperSnowballResponse` | 基于 OpenAlex 图谱 + OpenCitations COCI + Crossref `reference` 三重容错；自动剔除种子自身重复，计算 `references`、`citations`、`coCitedFoundations` 与 `coCitingFrontiers` |
| `literature:public-verify-bibliography` | `publicVerifyBibliography(req)` | `PublicBibliographyVerifyRequest`: `rawInput?` (多行原始参考文献文本) 或 `candidates?` (`PublicBibliographyCandidate[]`) | `PublicBibliographyVerifyResponse` | 单批封顶 `40` 条、有界并发度 `4`；交叉核验 Crossref / OpenAlex / PubMed 注册记录；精准拦截虚假幻觉 DOI、标题张冠李戴（相似度 `< 0.35`）、年份偏差（`>= 2` 年）及撤稿预警 |
| `literature:lookup-zotero-preview-sync` | `lookupZoteroPreviewSync(req)` | `LookupZoteroSyncRequest`: `items` (`1–50` 篇文献题录、撤稿标记、步骤笔记与本地 PDF 路径), `collection?`, `extraTags?`, `attachLocalPdfs?`, `writeProtocolNotes?` | `LookupZoteroSyncDryRunResult` | **零副作用预检（不直接改写本地 Zotero 库）**；清洗控制字符并校验本地 PDF SHA-256 后暂存至统一文献库；可写时签发 `10 分钟` TTL `approvalToken`，未启动 Zotero 时无感降级输出 `.ris` / `CSL-JSON` |
| `literature:lookup-zotero-commit-sync` | `lookupZoteroCommitSync(token)` | `approvalToken: string`（由 `preview-sync` 签发的非空授权令牌） | `LookupZoteroSyncCommitResult` | **强制单次消费（执行前立即从内存 `Map` 吊销令牌，严防重放）**；过期（`> 10 min`）或跨 Store 令牌立即拒绝；主条目提交后最佳努力挂载实验步骤卡与期刊指标子笔记 |

---

### 2. 开放自然语言 AI 对话工具参考（已接入 `v0.31.1-alpha` 统一 21 技能 / 63 工具对话目录）

`public_paper_lookup` 与 `verify_bibliography_citations` 已在 `src/renderer/research/literatureAgentTools.ts`、`src/renderer/research/conversationSkills.ts` 及 `scripts/chat-tools-audit.mjs` 中原生开放注册（同时兼容隐藏 `/lookup` 指令跳转至 `Literature → 论文查阅台`）；跨模块流转与本地分页检索同步由查阅台工作区及 `ReadingCompanion` 提供：

| 工具名称 (`tool`) | 核心参数 Schema（均经 `knownKeys` 严格白名单校验） | 功能职责与跨模块联动 | 零幻觉与安全防护规则 |
| --- | --- | --- | --- |
| `public_paper_lookup` | `query` (必填, `<=500` 字), `expandedQueries?` (`<=3` 条), `sources?` (7 源子集), `openAccessOnly?` (`boolean`), `yearFrom?`, `yearTo?`, `limit?` (`1–40`, 默认 `12`), `citationStyle?` (`gbt7714` / `acs` / `apa` / `bibtex` / `ris` / `csljson`) | 并发检索七大免密钥公开学术接口，自动关联本地 `Preview` 已缓存论文 ID（`localPreviewPaperId`），返回去重题录、撤稿预警、OpenAlex 公开指标、Europe PMC 全文片段与 6 种标准引文 | 未知参数键直接拒绝；无桌面网络通道时返回 `offlineFallback: true` 空列表，绝不伪造外部文献；自动将核验条目写入会话真实引文池 |
| `lookup_paper_passages` | `query` (必填, 支持 `"..."` 精确短语, `<=400` 字), `folderId?` (文件夹 ID 或名称), `paperId?`, `limit?` (`1–40`, 默认 `12`), `citationStyle?` (默认 `gbt7714`) | 按需增量索引（单批最多 `20` 篇）并跨本地论文与 SI PDF 分页缓存、导读摘要与笔记执行全文检索，返回带 `[p.X]` 页码出处的原文片段与标准引文 | 仅从本地真实 PDF 页文本与用户库记录切片（verbatim slicing）；全程绑定会话 `AbortSignal` 支持随时中断；输出经 `boundedJSON` 限长防上下文溢出 |
| `lookup_extract_table_and_smiles` | `text?` (论文/SI 表格或实验文本), `paperId?` (指定本地论文 ID), `handoffToDraw?` (`boolean`, 默认 `false`) | 从传入文本或项目关联的本地 PDF 分页缓存中重建多列实验筛选表（表头、行、CSV、反应条目），识别标准化学名、分子式、Mod-10 核验 CAS 号、角色与 `SMILES`；`handoffToDraw: true` 时自动派发事件并导航至 `/draw` | **零输入或无匹配时如实返回空数组，绝不编造未知化学 `SMILES`、CAS 号或虚构表格行**；仅接纳标准化学词典精确匹配或确定性 IUPAC 规则解析结果 |
| `lookup_extract_si_fingerprints` | `text?` (SI 表征文本), `paperId?`, `measuredPeaks?` (`Array<{ position: number, unit, label?: string }>`, `unit` 为 `ppm` / `min` / `cm-1` / `m/z`), `handoffToSpectrum?` (`boolean`, 默认 `false`) | 提取文献/SI 中的 `1H NMR`、`13C NMR`、`HRMS`、`IR`、`HPLC tR` 谱学指纹；传入 `measuredPeaks` 时即时执行容差匹配并输出 `matchReports`；`handoffToSpectrum: true` 时直推 `/spectrum` | 严格校验 `measuredPeaks` 数值有限性与单位枚举白名单；原文未报告的谱学维度绝不补全虚构峰位 |
| `lookup_watch_digest` | `action?` (`"list"` / `"subscribe"` / `"run"`, 默认 `"list"`), `kind?` (`"topic"` / `"author"` / `"journal"`), `query?` (关键词 / ORCID / ISSN), `label?`, `forceAll?` (`boolean`), `intervalHours?` (`1–8760`) | 管理当前项目的课题、学者 ORCID 或期刊 ISSN 追踪订阅：查看未读计数与最新简报（`list`）、新增/更新订阅（`subscribe`，自动识别 ORCID/ISSN 类型）或立即在线巡检生成增量简报（`run`） | 严格按当前活动 `projectID` 隔离订阅存储；`intervalHours` 强制边界约束 `[1, 8760]`；巡检发现的新文献自动写入会话可溯源引文列表 |
| `lookup_diagnose_sota_benchmark` | `text?`, `paperId?`, `topicTitle?`, `measuredYieldPercent?` (`0–100`), `measuredSelectivityPercent?` (`0–100`), `measuredTemperatureC?` (`-150–1500`), `measuredTimeHours?` (`(0, 10000]`), `measuredSolvent?`, `measuredCatalyst?`, `handoffToOptimization?` (`boolean`) | 提取文献反应条件与 SOTA 产率基准，融合当前项目统一实验存储中的实测数据（或显式传入的实测参数）执行差距归因诊断，生成带引文出处的论文 Discussion 对比段落，可选直推 `/optimization` | 所有实测产率、选择性、温度、时间参数均经物理合理区间校验；仅基于真实抽取的文献条件与实测记录计算差值，无实测数据时明确标记 `no_measured_data` |
| `lookup_clean_bibliography` | `rawText` (必填 `.bib` / `.ris` 参考文献文本), `format?` (`"auto"` / `"bibtex"` / `"ris"`), `outputFormat?` (`"bibtex"` / `"ris"`), `journalStyle?` (`"iso4_abbrev"` / `"expanded_full"` / `"preserve"`), `textEncoding?` (`"unicode"` / `"bibtex_latex"` / `"preserve"`), `upgradePreprints?` (`boolean`), `protectAcronymsInBibtex?` (`boolean`) | 对 `.bib` / `.ris` 参考文献库执行预印本（arXiv / ChemRxiv / bioRxiv / medRxiv / SSRN）自动升级正式同行评审期刊条目、无损去重、ISO-4 期刊标准缩写规范化及 LaTeX / `mhchem` 化学式与 Unicode 双向清洗 | 100% 纯本地确定性清洗，不编造不存在的期刊出版记录，无损保留全部本地 PDF 附件路径、标签与备注 |

---

## 四、核心源码模块索引（Module Map）

> [!NOTE]
> - 早期探索构建的 **八大领域 128 项通用科研公式计算器与 22 套专职计算工作台**已完整无损归档至独立分支 **`archive/scientific-calculators-128`**（提交 `ae3e3f6`）。
> - 原基于 `v0.19.2-alpha` 的独立开发快照已原封不动归档至 **`archive/paper-lookup-v019`**（提交 `1f74e10`）；当前版本 100% 构建于 **`v0.31.1-alpha`（回滚基线 `8ca942a`）** 之上。

| 层级 | 文件路径 | 核心职责说明 |
| --- | --- | --- |
| **共享契约层** | `src/shared/literature/publicLookupTypes.ts` | 七大公开学术接口元数据、查阅请求/响应、五级 OA PDF 拉取、双向滚雪球、引文防幻觉核验与反应条件抽取类型契约 |
| **共享契约层** | `src/shared/literature/advancedLookupContracts.ts` | 六大跨模块闭环核心类型契约与跨模块 CustomEvent 常量（`/draw`、`/spectrum`、双语段落对齐、文献追踪订阅、SOTA 对标诊断、Zotero Dry-Run 同步） |
| **共享算法与排版层** | `src/shared/literature/chemicalFormulaTypography.ts` & `pdfTableOcsr.ts` | 零误伤 IUPAC 化学式/核磁同位素/量纲 `<sub>`/`<sup>` 解析器、PDF 多列实验筛选表重建（支持双行单位表头合并与 RFC 4180 CSV）及 270+ 化学结构 `SMILES` + Mod-10 CAS 识别引擎 |
| **共享算法层** | `src/shared/literature/siSpectrumFingerprints.ts` | SI `1H/13C NMR`、`HRMS`、`IR`、`HPLC tR` 谱学指纹解析与实测峰位容差匹配引擎 |
| **共享算法层** | `src/shared/literature/designHandoff.ts` | 文献反应条件结构化抽取与 `v0.31.1-alpha` 多组分 `/design`（`buildMultiComponentFormulationBrief` -> `ExperimentGuide` & `DesignWorkspace`）流转载荷构造器 |
| **共享算法层** | `src/shared/literature/sotaBenchmarkDiagnosis.ts` | 项目实测结果与文献 SOTA 基准叠加诊断及论文 Discussion 对标段落生成器 |
| **题录底层净化层** | `src/shared/literature/citationFormatter.ts`、`citationBibCleanupPipeline.ts` & `src/renderer/reading/catalog.ts` | 7 格式题录导出（GB/T 7714、ACS、APA、BibTeX `--` 页码、EndNote `.enw`、RIS、CSL-JSON）、3000+ 期刊 ISO-4 缩写、LaTeX/`mhchem` 化学式清洗、预印本至正式期刊自动升级及 `shareText` 隐私防火墙 |
| **主进程服务层** | `electron/public-paper-lookup.ts` & `electron/zotero-lookup-sync.ts` | `illuminate-public-lookup` 系统代理感知网络分区、七源并发流式检索、五级受控 OA PDF 下载、双向滚雪球、批量引文幻觉核验与本地 Zotero 10 分钟令牌 Dry-Run 同步 |
| **主进程 IPC 层** | `electron/literature-store.ts`、`electron/literature-ipc.ts` & `electron/preload.cts` | `assertTrustedWindow` 主窗口帧鉴权与 `literature:public-*`、`literature:lookup-zotero-*` IPC 路由绑定（零 AGPL `paper-search-adapter` 残留） |
| **文献与模块化查阅视图层** | `src/renderer/literature/LiteratureWorkspace.tsx` & `src/renderer/lookup/{PaperLookupWorkspace,LookupWebSearchView,LookupSnowballDrawer,LookupLocalSearchView,LookupComparisonMatrixView,LookupCitationsView}.tsx` | 启动台「文献与资料」内嵌四阶段查阅台（① 全网七源流式查阅 + 学校 WebVPN 一键互通 → ② 引文滚雪球与课题追踪 → ③ 本地 PDF 检索与横向对比流转 → ④ 7 格式题录导出与 Zotero 同步，各视图均 `< 900` 行） |
| **连续滚动阅读与伴读层** | `src/renderer/pdf/{PdfReader.tsx,pdfReaderUtils.ts}` & `src/renderer/reading/{ReadingCompanion.tsx,translation.ts,passages.ts,ReferenceButton.tsx,LibraryTable.tsx}` | 连续跨页滚动阅读器跨页拆分化学式检索、双栏跨图分带阅读序重构、左右双向段落同步、伴读栏第三标签 `表格/结构`（表格 CSV / SMILES / SI 谱图指纹）及 `AssistantPane` `[p.X]` 页码胶囊直达 |
| **对话技能层** | `src/renderer/research/{literatureAgentTools.ts,conversationSkills.ts}` | `public_paper_lookup` 与 `verify_bibliography_citations` 开放自然语言 AI 工具及 `/lookup` 导航别名 |
