import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import {
  PAPERSEARCH_TESTED_COMMIT,
  PAPERSEARCH_TESTED_VERSION,
  type LiteratureAdapterSettings,
  type LiteratureAPI,
  type PaperSearchConfigEntry,
  type PaperSearchEnvironmentStatus,
  type PaperSearchKeyTestResult,
} from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import {
  DEFAULT_OPEN_SOURCES,
  LITERATURE_SOURCE_CATALOG,
} from "./deepseekPlanner";

export interface LiteratureSettingsTabProps {
  api?: LiteratureAPI;
  environment?: PaperSearchEnvironmentStatus;
  focusSection?: {
    seq: number;
    section?: string;
  };
  onRefreshEnvironment: (validateKeys?: boolean) => Promise<void>;
  onOpenAppSettings?: () => void;
}

const DEFAULT_CONFIG_CATALOG: readonly Omit<
  PaperSearchConfigEntry,
  "configured" | "source" | "maskedValue"
>[] = [
  {
    key: "SEMANTIC_SCHOLAR_API_KEY",
    category: "recommended",
    label: "Semantic Scholar API Key",
    description: "解锁 Full Text 全文正文实验片段检索与更高引文查询速率",
    testable: true,
  },
  {
    key: "EASYSCHOLAR_KEY",
    category: "recommended",
    label: "EasyScholar 密钥",
    description: "查询权威期刊影响因子 (IF / 5年 IF)、JCR 分区、中科院升级版分区与新锐分区",
    testable: true,
  },
  {
    key: "UNPAYWALL_EMAIL",
    category: "recommended",
    label: "Unpaywall 联系邮箱",
    description: "开启 Unpaywall 全球合法开放获取 (OA) PDF 全文定位通道",
    testable: true,
  },
  {
    key: "NCBI_API_KEY",
    category: "recommended",
    label: "NCBI (PubMed / PMC) API Key",
    description: "提升 PubMed 与 PMC 全文及开放获取补充材料 (SI) 并发配额",
    testable: true,
  },
  {
    key: "CROSSREF_MAILTO",
    category: "recommended",
    label: "Crossref Polite Pool 邮箱",
    description: "进入 Crossref 优先高速池，提升 DOI 核验与参考文献稳定性",
    testable: false,
  },
  {
    key: "ELSEVIER_API_KEY",
    category: "publisher",
    label: "Elsevier API Key",
    description: "用于 ScienceDirect 全文 TDM API 与 Scopus 检索",
    testable: true,
  },
  {
    key: "ELSEVIER_INSTTOKEN",
    category: "publisher",
    label: "Elsevier Institution Token",
    description: "机构订阅环境下配合 Elsevier API Key 获取授权全文",
    testable: false,
  },
  {
    key: "WILEY_TDM_TOKEN",
    category: "publisher",
    label: "Wiley TDM Token",
    description: "用于 Wiley 期刊（如 Angew. Chem.）合法文本挖掘与全文下载",
    testable: true,
  },
  {
    key: "SPRINGER_API_KEY",
    category: "publisher",
    label: "Springer Nature Metadata API Key",
    description: "用于 Springer / Nature 期刊元数据高级检索",
    testable: true,
  },
  {
    key: "SPRINGER_OPENACCESS_API_KEY",
    category: "publisher",
    label: "Springer OpenAccess API Key",
    description: "用于 Nature Communications 等开放获取全文与 SI 获取",
    testable: true,
  },
  {
    key: "WOS_API_KEY",
    category: "search",
    label: "Web of Science Starter API Key",
    description: "启用科睿唯安 Web of Science 核心合集检索数据源",
    testable: true,
  },
  {
    key: "IEEE_API_KEY",
    category: "search",
    label: "IEEE Xplore API Key",
    description: "启用 IEEE 期刊与会议文献检索数据源",
    testable: true,
  },
  {
    key: "CORE_API_KEY",
    category: "search",
    label: "CORE API Key",
    description: "提升全球开放获取机构知识库 CORE 检索速率",
    testable: true,
  },
];

export function LiteratureSettingsTab({
  api,
  environment,
  focusSection,
  onRefreshEnvironment,
  onOpenAppSettings,
}: LiteratureSettingsTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrubText = (text: string) => anonymizeText(text, blindReview);
  const scrubPath = (p: string) => anonymizePath(p, blindReview);

  const cliCardRef = useRef<HTMLElement>(null);
  const apiKeysCardRef = useRef<HTMLElement>(null);
  const schoolCardRef = useRef<HTMLElement>(null);
  const zoteroCardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!focusSection?.section) return;
    const target =
      focusSection.section === "api-keys"
        ? apiKeysCardRef.current
        : focusSection.section === "school"
          ? schoolCardRef.current
          : focusSection.section === "zotero"
            ? zoteroCardRef.current
            : cliCardRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusSection]);

  // 1 & 2. CLI Update / Install / Custom Path state
  const [customCliDraft, setCustomCliDraft] = useState(
    environment?.adapterSettings.customCliPath ?? "",
  );
  const [updateCheckInfo, setUpdateCheckInfo] = useState<string>();
  const [cliBusy, setCliBusy] = useState(false);

  // 3. API Keys masked draft inputs & connection test state
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [keyTestResults, setKeyTestResults] = useState<
    Record<string, PaperSearchKeyTestResult>
  >({});
  const [testingKeyName, setTestingKeyName] = useState<string>();

  // 5. School / Fudan University CARSI state
  const [schoolInstitution, setSchoolInstitution] = useState(
    environment?.school.schoolName ?? "",
  );
  const [schoolAlsoName, setSchoolAlsoName] = useState(
    environment?.school.schoolNameEn ?? "",
  );
  const [carsiOnly, setCarsiOnly] = useState(true);
  const [enableSchoolDownload, setEnableSchoolDownload] = useState(
    environment?.school.enabled ?? true,
  );
  const [carsiKeyword, setCarsiKeyword] = useState("");
  const [carsiCandidates, setCarsiCandidates] = useState<
    Array<{ name: string; name_en?: string; domain?: string; entity_id?: string }>
  >([]);
  const [schoolTestDoi, setSchoolTestDoi] = useState("10.1038/s41586-023-06792-0");
  const [schoolBusy, setSchoolBusy] = useState(false);

  // 6. Adapter download settings state
  const [adapterDraft, setAdapterDraft] = useState<LiteratureAdapterSettings>(() =>
    environment?.adapterSettings ?? {
      customCliPath: "",
      downloadDirectory: "",
      defaultSources: [...DEFAULT_OPEN_SOURCES],
      concurrencyMode: "serial",
      maxConcurrentDownloads: 2,
      timeoutSec: 90,
      useSciHubFallback: false,
      autoVerifyDoi: true,
      discoverOaSupplements: true,
    },
  );

  // 7. Zotero linkage settings state
  const [zoteroSaveSi, setZoteroSaveSi] = useState(
    environment?.zotero.supplements ?? true,
  );
  const [zoteroWriteMetrics, setZoteroWriteMetrics] = useState(
    environment?.zotero.metrics.on ?? false,
  );
  const [zoteroMetricsZone, setZoteroMetricsZone] = useState(
    environment?.zotero.metrics.zone ?? "cas_upgraded",
  );
  const [zoteroImpactField, setZoteroImpactField] = useState(
    environment?.zotero.metrics.fields.impact ?? "extra",
  );

  // 8. Logs & Diagnostics
  const [failuresReportText, setFailuresReportText] = useState<string>();
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(false);

  const [notice, setNotice] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const schoolReady=!!api && !!environment?.school.installed && !cliBusy;
  const clearSchoolFeedback=()=>{
    setErrorMessage(undefined);
    setNotice(undefined);
  };
  const reportSchoolResult=(res:{ok:boolean;message:string})=>{
    if (!res.ok) setErrorMessage(scrubText(res.message || "机构访问未配置成功，请重新检测环境。"));
    else setNotice(scrubText(res.message));
  };
  const reportSchoolError=(error:unknown)=>setErrorMessage(
    (error instanceof Error ? error.message : String(error))
      .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,""));

  useEffect(() => {
    if (!environment) return;
    setCustomCliDraft(environment.adapterSettings.customCliPath);
    setAdapterDraft(environment.adapterSettings);
    if (environment.school.schoolName) {
      setSchoolInstitution(environment.school.schoolName);
    }
    if (environment.school.schoolNameEn) {
      setSchoolAlsoName(environment.school.schoolNameEn);
    }
    setZoteroSaveSi(environment.zotero.supplements);
    setZoteroWriteMetrics(environment.zotero.metrics.on);
    if (environment.zotero.metrics.zone) {
      setZoteroMetricsZone(environment.zotero.metrics.zone);
    }
    if (environment.zotero.metrics.fields.impact) {
      setZoteroImpactField(environment.zotero.metrics.fields.impact);
    }
  }, [environment]);

  const mergedConfigEntries: PaperSearchConfigEntry[] = useMemo(() => {
    const liveByKey = new Map(
      (environment?.configEntries ?? []).map((e) => [e.key, e]),
    );
    const list: PaperSearchConfigEntry[] = DEFAULT_CONFIG_CATALOG.map((base) => {
      const live = liveByKey.get(base.key);
      return (
        live ?? {
          ...base,
          configured: false,
          source: "unset",
          maskedValue: "",
        }
      );
    });
    for (const extra of environment?.configEntries ?? []) {
      if (
        !list.some((item) => item.key === extra.key) &&
        (extra.category === "recommended" ||
          extra.category === "publisher" ||
          extra.category === "search")
      ) {
        list.push(extra);
      }
    }
    return list;
  }, [environment]);

  const groupedKeys = useMemo(
    () => ({
      recommended: mergedConfigEntries.filter((e) => e.category === "recommended"),
      publisher: mergedConfigEntries.filter((e) => e.category === "publisher"),
      search: mergedConfigEntries.filter((e) => e.category === "search"),
    }),
    [mergedConfigEntries],
  );

  const savePatch = async (patch: Partial<LiteratureAdapterSettings>, msg?: string) => {
    if (!api) return;
    setErrorMessage(undefined);
    try {
      const updated = await api.saveAdapterSettings(patch);
      setAdapterDraft(updated);
      await onRefreshEnvironment();
      if (msg) setNotice(msg);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveConfigKey = async (key: string) => {
    if (!api) return;
    const val = (keyDrafts[key] ?? "").trim();
    if (!val) {
      setErrorMessage(`请输入 ${key} 的值后再点击保存。`);
      return;
    }
    setErrorMessage(undefined);
    try {
      await api.setConfigKey(key, val);
      setKeyDrafts((prev) => ({ ...prev, [key]: "" }));
      await onRefreshEnvironment();
      setNotice(`${key} 已安全写入本地受控配置（界面仅保留脱敏掩码，绝不明文导出）。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUnsetConfigKey = async (key: string) => {
    if (!api) return;
    setErrorMessage(undefined);
    try {
      await api.unsetConfigKey(key);
      await onRefreshEnvironment();
      setNotice(`已清除 ${key}。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestKey = async (key?: string) => {
    if (!api) return;
    setTestingKeyName(key ?? "__ALL__");
    setErrorMessage(undefined);
    try {
      const results = await api.testConfigKey(key);
      setKeyTestResults((prev) => {
        const next = { ...prev };
        for (const r of results) {
          next[r.key] = r;
        }
        return next;
      });
      if (!key) {
        const okCount = results.filter((r) => r.ok).length;
        setNotice(`已完成 ${results.length} 项配置连通性测试（通过 ${okCount} 项）。`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingKeyName(undefined);
    }
  };

  const handleQuickFillFudanCarsi = async () => {
    setSchoolInstitution("复旦大学");
    setSchoolAlsoName("Fudan University");
    setCarsiOnly(true);
    setEnableSchoolDownload(true);
    if (!api) {
      setNotice(
        scrubText("已在表单填入复旦大学 CARSI 推荐参数（桌面版中点击“保存并应用学校配置”即可生效）。"),
      );
      return;
    }
    setSchoolBusy(true);
    clearSchoolFeedback();
    try {
      const res = await api.configureSchool({
        institution: "复旦大学",
        alsoName: "Fudan University",
        carsiOnly: true,
        enableSchoolDownload: true,
      });
      await onRefreshEnvironment();
      reportSchoolResult(res);
    } catch (err) {
      reportSchoolError(err);
    } finally {
      setSchoolBusy(false);
    }
  };

  const handleApplySchoolSetup = async () => {
    if (!api) return;
    if (!schoolInstitution.trim()) {
      setErrorMessage("请输入高校或科研机构名称。");
      return;
    }
    setSchoolBusy(true);
    clearSchoolFeedback();
    try {
      const res = await api.configureSchool({
        institution: schoolInstitution.trim(),
        alsoName: schoolAlsoName.trim() || undefined,
        carsiOnly,
        enableSchoolDownload,
      });
      if (res.candidates?.length) {
        setCarsiCandidates(res.candidates);
      }
      await onRefreshEnvironment();
      reportSchoolResult(res);
    } catch (err) {
      reportSchoolError(err);
    } finally {
      setSchoolBusy(false);
    }
  };

  const renderKeyGroup = (
    title: string,
    subtitle: string,
    entries: readonly PaperSearchConfigEntry[],
  ) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <div>
        <strong style={{ fontSize: 13 }}>{title}</strong>
        <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>{subtitle}</div>
      </div>

      {entries.map((entry) => {
        const testRes = keyTestResults[entry.key];
        return (
          <div key={entry.key} className="lit-key-row">
            <div className="lit-section-head">
              <div>
                <strong style={{ fontSize: 12.5 }}>{entry.label}</strong>{" "}
                <code className="lit-mono" style={{ color: "var(--muted)" }}>
                  ({entry.key})
                </code>
                <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  {entry.description}
                </div>
              </div>

              <div className="lit-chip-row">
                <span
                  className="lit-badge"
                  data-tone={entry.configured ? "green" : "warning"}
                >
                  {entry.configured
                    ? `已配置 (${entry.maskedValue || "••••••"})`
                    : "未配置"}
                </span>
                {testRes && (
                  <span
                    className="lit-badge"
                    data-tone={testRes.ok ? "green" : "warning"}
                    title={testRes.message}
                  >
                    {testRes.ok ? "连接正常" : `测试未通过: ${testRes.status}`}
                  </span>
                )}
              </div>
            </div>

            <div className="lit-search-row">
              <input
                type="password"
                autoComplete="off"
                className="lit-input"
                style={{ flex: "1 1 200px", padding: "5px 9px", fontSize: 12 }}
                value={keyDrafts[entry.key] ?? ""}
                onChange={(e) =>
                  setKeyDrafts((prev) => ({
                    ...prev,
                    [entry.key]: e.target.value,
                  }))
                }
                placeholder={
                  entry.configured
                    ? "输入新密钥以覆盖更新（本地掩码保护，不回显明文）…"
                    : `输入 ${entry.key}…`
                }
                aria-label={`${entry.label} 密码输入框`}
              />

              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-primary"
                disabled={!api || !(keyDrafts[entry.key] ?? "").trim()}
                onClick={() => void handleSaveConfigKey(entry.key)}
              >
                保存
              </button>

              {entry.configured && (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  disabled={!api}
                  onClick={() => void handleUnsetConfigKey(entry.key)}
                >
                  清除
                </button>
              )}

              {entry.testable && (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm lit-btn-soft"
                  disabled={!api || testingKeyName === entry.key}
                  onClick={() => void handleTestKey(entry.key)}
                >
                  {testingKeyName === entry.key ? "测试中…" : "测试连接"}
                </button>
              )}
            </div>

            {testRes?.message && (
              <div
                style={{
                  fontSize: 11.5,
                  color: testRes.ok ? "var(--signal-green)" : "var(--warning)",
                }}
              >
                {scrubText(testRes.message)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrubText(errorMessage)}</span>
          </div>
        </div>
      )}

      {notice && !errorMessage && (
        <div className="lit-banner" data-tone="success" role="status">
          <div className="lit-banner-copy">
            <Icon name="check" size={16} />
            <span>{scrubText(notice)}</span>
          </div>
        </div>
      )}

      <div className="lit-settings-grid">
        {/* 1 & 2. PaperSearch Installation, Version Management, Runtime & CLI Path + Desktop Extension */}
        <section
          ref={cliCardRef}
          className="lit-card"
          aria-label="PaperSearch 安装检测、版本管理与命令行路径"
        >
          <div className="lit-section-head">
            <div>
              <h2 className="lit-section-title">
                <Icon name="terminal" size={16} />
                1. PaperSearch 引擎检测、版本管理与运行环境
              </h2>
              <p className="lit-section-sub">
                通过进程外受控 CLI 适配器调用外部 PaperSearch（基准验证版本 v{PAPERSEARCH_TESTED_VERSION} · commit {PAPERSEARCH_TESTED_COMMIT.slice(0, 8)}）
              </p>
            </div>

            {onOpenAppSettings && (
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                onClick={onOpenAppSettings}
              >
                DeepSeek / 全局模型设置…
              </button>
            )}
          </div>

          <div className="lit-chip-row">
            <span
              className="lit-badge"
              data-tone={environment?.installed ? "green" : "warning"}
            >
              状态:{" "}
              {environment?.installed
                ? `已就绪 v${environment.version || PAPERSEARCH_TESTED_VERSION}`
                : "未检测到 CLI"}
            </span>
            <span className="lit-badge">
              测试基准: v{environment?.testedVersion || PAPERSEARCH_TESTED_VERSION}
            </span>
            {environment?.nodeVersion && (
              <span className="lit-badge" data-tone="blue">
                Node: {environment.nodeVersion}
              </span>
            )}
            <span className="lit-badge">
              浏览器: {scrubText(environment?.browserDetected || "自动检测 Chrome / Edge")}
            </span>
          </div>

          <div className="lit-card-subtle" style={{ fontSize: 12, lineHeight: 1.6 }}>
            <div>
              <strong>Node 运行时：</strong>
              <code className="lit-mono">
                {scrubPath(environment?.nodeExecutable || "系统 PATH node")}
              </code>
            </div>
            <div>
              <strong>CLI 解析入口：</strong>
              <code className="lit-mono">
                {scrubPath(
                  environment?.resolvedEntryScript ||
                    environment?.cliPath ||
                    "未检测到（可点击下方一键安装或指定路径）",
                )}
              </code>
            </div>
            <div>
              <strong>配置文件路径：</strong>
              <code className="lit-mono">
                {scrubPath(environment?.configPath || "~/.paper-search/config.json")}
              </code>
            </div>
          </div>

          <div className="lit-chip-row">
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api || cliBusy}
              onClick={() => void onRefreshEnvironment(false)}
            >
              <Icon name="refresh" size={12} />
              重新检测环境
            </button>

            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api || cliBusy}
              onClick={() => {
                if (!api) return;
                setCliBusy(true);
                void api
                  .checkUpdates()
                  .then((u) => {
                    setUpdateCheckInfo(
                      `当前 v${u.current}${u.latest ? ` · 最新 v${u.latest}` : ""} · ${
                        u.hasUpdate ? "发现可用新版本" : "已是最新版本"
                      }${u.notes ? ` (${u.notes})` : ""}`,
                    );
                  })
                  .catch((e) =>
                    setErrorMessage(e instanceof Error ? e.message : String(e)),
                  )
                  .finally(() => setCliBusy(false));
              }}
            >
              检查更新
            </button>

            <button
              type="button"
              className="lit-btn lit-btn-sm lit-btn-primary"
              disabled={!api || cliBusy}
              onClick={() => {
                if (!api) return;
                setCliBusy(true);
                const action = environment?.installed ? "update" : "install";
                void api
                  .installOrUpdateCli(action)
                  .then(async (res) => {
                    await onRefreshEnvironment();
                    setNotice(res.message);
                  })
                  .catch((e) =>
                    setErrorMessage(e instanceof Error ? e.message : String(e)),
                  )
                  .finally(() => setCliBusy(false));
              }}
            >
              {cliBusy
                ? "正在执行…"
                : environment?.installed
                  ? "一键升级 PaperSearch"
                  : "一键安装 PaperSearch"}
            </button>

            {api && (
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                onClick={() => {
                  void api
                    .openExternalSettings()
                    .then((r) => setNotice(r.message))
                    .catch((e) =>
                      setErrorMessage(e instanceof Error ? e.message : String(e)),
                    );
                }}
              >
                打开外部原生设置页
              </button>
            )}
          </div>

          {updateCheckInfo && (
            <div className="lit-provenance">
              <span>{scrubText(updateCheckInfo)}</span>
            </div>
          )}

          <hr style={{ width: "100%", border: 0, borderTop: "1px solid var(--line)" }} />

          <h3 className="lit-section-title" style={{ fontSize: 13 }}>
            2. 命令行自定义路径与桌面浏览器扩展 (`paper-search school install`)
          </h3>

          <div className="lit-search-row">
            <input
              type="text"
              className="lit-input"
              style={{ flex: "1 1 200px", fontSize: 12 }}
              value={blindReview.enabled ? scrubPath(customCliDraft) : customCliDraft}
              onChange={(e) => setCustomCliDraft(e.target.value)}
              placeholder="留空则自动解析全局 paper-search / dist/cli.js"
              aria-label="自定义 PaperSearch CLI 路径"
            />
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api}
              onClick={() => {
                if (!api) return;
                void api.pickCliExecutable().then((picked) => {
                  if (picked) {
                    setCustomCliDraft(picked);
                    void savePatch({ customCliPath: picked }, "已更新自定义 CLI 路径。");
                  }
                });
              }}
            >
              选择路径…
            </button>
            <button
              type="button"
              className="lit-btn lit-btn-sm lit-btn-soft"
              disabled={!api}
              onClick={() =>
                void savePatch({ customCliPath: customCliDraft.trim() }, "已保存 CLI 路径设置。")
              }
            >
              应用
            </button>
            {customCliDraft && (
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                disabled={!api}
                onClick={() => {
                  setCustomCliDraft("");
                  void savePatch({ customCliPath: "" }, "已恢复自动解析 CLI 路径。");
                }}
              >
                重置自动检测
              </button>
            )}
          </div>

          <div className="lit-card-subtle">
            <div className="lit-section-head">
              <div>
                <strong style={{ fontSize: 12.5 }}>桌面浏览器协同扩展状态</strong>
                <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  用于学校 CARSI 订阅全文下载与中国知网 (CNKI) 单用户合规检索
                </div>
              </div>
              <div className="lit-chip-row">
                <span
                  className="lit-badge"
                  data-tone={environment?.school.installed ? "green" : "warning"}
                >
                  {environment?.school.installed
                    ? environment.school.upToDate
                      ? "扩展已安装且最新"
                      : "已安装 (建议更新)"
                    : "未安装扩展"}
                </span>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm lit-btn-soft"
                  disabled={!api || cliBusy}
                  onClick={() => {
                    if (!api) return;
                    clearSchoolFeedback();
                    setCliBusy(true);
                    void api
                      .installSchoolExtension({ force: Boolean(environment?.school.installed) })
                      .then(async (res) => {
                        await onRefreshEnvironment();
                        reportSchoolResult(res);
                      })
                      .catch(reportSchoolError)
                      .finally(() => setCliBusy(false));
                  }}
                >
                  {environment?.school.installed ? "修复 / 更新桌面扩展" : "安装桌面扩展"}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 5. School Institutional Authentication & Fudan University CARSI */}
        <section
          ref={schoolCardRef}
          className="lit-card"
          aria-label="学校机构认证与 CARSI 配置"
        >
          <div className="lit-section-head">
            <div>
              <h2 className="lit-section-title">
                <Icon name="check" size={16} />
                5. 学校机构认证与 CARSI 联盟配置
              </h2>
              <p className="lit-section-sub">
                配置所属高校 IdP 认证信息后，可在系统外部浏览器完成本人统一身份认证，合法下载学校已订阅期刊全文与 SI
              </p>
            </div>

            <button
              type="button"
              className="lit-btn lit-btn-sm lit-btn-primary"
              disabled={!schoolReady || schoolBusy}
              onClick={() => void handleQuickFillFudanCarsi()}
            >
              <Icon name="spark" size={12} />
              {scrubText("一键填入复旦大学 CARSI 配置")}
            </button>
          </div>

          {environment && !environment.school.installed && (
            <p className="lit-section-sub" role="status">
              下方是可选的 PaperSearch 扩展设置。直接使用本页上方「登录学校」和批量 DOI 下载无需此扩展。
            </p>
          )}
          <div className="lit-chip-row">
            <span
              className="lit-badge"
              data-tone={environment?.school.enabled ? "green" : undefined}
            >
              当前机构:{" "}
              {scrubText(
                environment?.school.schoolName || "未绑定高校",
              )}
            </span>
            {environment?.school.federation && (
              <span className="lit-badge" data-tone="blue">
                联盟: {scrubText(environment.school.federationName || environment.school.federation)}
              </span>
            )}
            {environment?.school.idpEntityId && (
              <span className="lit-badge lit-mono">
                IdP: {scrubText(environment.school.idpEntityId)}
              </span>
            )}
          </div>

          <div className="lit-field-grid">
            <div className="lit-field">
              <label>高校/机构中文名称</label>
              <input
                type="text"
                className="lit-input"
                value={blindReview.enabled ? scrubText(schoolInstitution) : schoolInstitution}
                onChange={(e) => setSchoolInstitution(e.target.value)}
                placeholder={scrubText("例如：复旦大学")}
              />
            </div>
            <div className="lit-field">
              <label>英文名称 / 别名（可选）</label>
              <input
                type="text"
                className="lit-input"
                value={blindReview.enabled ? scrubText(schoolAlsoName) : schoolAlsoName}
                onChange={(e) => setSchoolAlsoName(e.target.value)}
                placeholder={scrubText("例如：Fudan University")}
              />
            </div>
          </div>

          <div className="lit-filter-group">
            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={carsiOnly}
                onChange={(e) => setCarsiOnly(e.target.checked)}
              />
              <span>优先匹配中国教育科研计算机网 CARSI 联盟成员</span>
            </label>
            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={enableSchoolDownload}
                onChange={(e) => setEnableSchoolDownload(e.target.checked)}
              />
              <span>启用学校机构订阅全文与 SI 获取通道</span>
            </label>
            <button
              type="button"
              className="lit-btn lit-btn-sm lit-btn-soft"
              disabled={!schoolReady || schoolBusy}
              onClick={() => void handleApplySchoolSetup()}
            >
              保存并应用学校配置
            </button>
          </div>

          {/* CARSI Member University Search */}
          <div className="lit-card-subtle">
            <div className="lit-search-row">
              <input
                type="search"
                className="lit-input"
                style={{ flex: "1 1 180px", padding: "5px 9px", fontSize: 12 }}
                value={carsiKeyword}
                onChange={(e) => setCarsiKeyword(e.target.value)}
                placeholder="检索全国 CARSI 成员高校名录…"
              />
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                disabled={!schoolReady || schoolBusy}
                onClick={() => {
                  if (!api) return;
                  clearSchoolFeedback();
                  setSchoolBusy(true);
                  void api
                    .listCarsiSchools(carsiKeyword.trim())
                    .then((list) => setCarsiCandidates(list))
                    .catch(reportSchoolError)
                    .finally(() => setSchoolBusy(false));
                }}
              >
                检索 CARSI 高校
              </button>
            </div>

            {carsiCandidates.length > 0 && (
              <div className="lit-chip-row" style={{ marginTop: 8 }}>
                {carsiCandidates.slice(0, 12).map((cand) => (
                  <button
                    key={`${cand.name}-${cand.entity_id ?? ""}`}
                    type="button"
                    className="lit-source-chip"
                    onClick={() => {
                      setSchoolInstitution(cand.name);
                      setSchoolAlsoName(cand.name_en ?? "");
                    }}
                  >
                    {scrubText(cand.name)}
                    {cand.domain ? ` (${cand.domain})` : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Test School Login in External Browser */}
          <div className="lit-card-subtle">
            <strong style={{ fontSize: 12.5 }}>
              验证学校订阅登录（启动外部浏览器完成本人统一身份认证）
            </strong>
            <div className="lit-search-row" style={{ marginTop: 6 }}>
              <input
                type="text"
                className="lit-input"
                style={{ flex: "1 1 200px", padding: "5px 9px", fontSize: 12 }}
                value={schoolTestDoi}
                onChange={(e) => setSchoolTestDoi(e.target.value)}
                placeholder="输入订阅期刊文章 DOI，如 10.1038/s41586-023-06792-0"
              />
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-primary"
                disabled={!schoolReady || schoolBusy || !schoolTestDoi.trim()}
                onClick={() => {
                  if (!api) return;
                  clearSchoolFeedback();
                  setSchoolBusy(true);
                  void api
                    .testSchoolLogin(schoolTestDoi.trim())
                    .then(reportSchoolResult)
                    .catch(reportSchoolError)
                    .finally(() => setSchoolBusy(false));
                }}
              >
                测试学校登录
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* 3. API Key Configuration & Connection Testing */}
      <section
        ref={apiKeysCardRef}
        className="lit-card"
        aria-label="API Key 配置与连接测试"
      >
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="settings" size={16} />
              3. API Key 掩码管理与实时连通性测试
            </h2>
            <p className="lit-section-sub">
              所有密钥均采用密码框输入与脱敏掩码展示，严禁任何明文回显或明文导出；支持单个或批量在线验证有效性
            </p>
          </div>
          <button
            type="button"
            className="lit-btn lit-btn-sm lit-btn-soft"
            disabled={!api || testingKeyName === "__ALL__"}
            onClick={() => void handleTestKey(undefined)}
          >
            <Icon name="refresh" size={12} />
            {testingKeyName === "__ALL__" ? "批量测试中…" : "测试全部已配置 Key"}
          </button>
        </div>

        <div className="lit-settings-grid">
          {renderKeyGroup(
            "① 推荐核心配置 (Recommended)",
            "强烈建议配置 Semantic Scholar（正文片段检索）、EasyScholar（影响因子与中科院分区）与 Unpaywall 邮箱",
            groupedKeys.recommended,
          )}
          {renderKeyGroup(
            "② 出版社全文 TDM 接口 (Publisher Full-Text)",
            "用于 Elsevier / Wiley / Springer Nature 官方授权全文与开放获取补充材料获取",
            groupedKeys.publisher,
          )}
        </div>

        {renderKeyGroup(
          "③ 扩展专业检索源 (Extended Databases)",
          "启用 Web of Science、IEEE Xplore 与 CORE 高速检索接口",
          groupedKeys.search,
        )}
      </section>

      {/* 4. Search Databases Matrix (20+ Sources) */}
      <section className="lit-card" aria-label="20+ 检索数据库开关与能力矩阵">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="library" size={16} />
              4. 检索数据库默认开关与可用性矩阵（{LITERATURE_SOURCE_CATALOG.length} 个数据源）
            </h2>
            <p className="lit-section-sub">
              勾选作为 Search 页面的默认启用数据源，实时展示各数据库的检索、全文下载、正文片段、引文与 Key 状态
            </p>
          </div>

          <div className="lit-chip-row">
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api}
              onClick={() =>
                void savePatch(
                  { defaultSources: [...DEFAULT_OPEN_SOURCES] },
                  "已恢复推荐默认检索源。",
                )
              }
            >
              重置推荐默认源
            </button>
          </div>
        </div>

        <div className="lit-table-wrap">
          <table className="lit-table">
            <thead>
              <tr>
                <th>默认启用</th>
                <th>数据源</th>
                <th>分组与说明</th>
                <th>能力矩阵</th>
                <th>密钥/状态</th>
              </tr>
            </thead>
            <tbody>
              {LITERATURE_SOURCE_CATALOG.map((src) => {
                const livePlat = environment?.platforms.find(
                  (p) => p.platform === src.id,
                );
                const enabledByDefault = adapterDraft.defaultSources.includes(src.id);
                const keyEntry = src.apiKeyName
                  ? mergedConfigEntries.find((e) => e.key === src.apiKeyName)
                  : undefined;
                const keyReady =
                  !src.requiresApiKey ||
                  Boolean(keyEntry?.configured) ||
                  livePlat?.apiKeyStatus === "configured";

                return (
                  <tr key={src.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={enabledByDefault}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...adapterDraft.defaultSources, src.id]))
                            : adapterDraft.defaultSources.filter((s) => s !== src.id);
                          setAdapterDraft((prev) => ({
                            ...prev,
                            defaultSources: next,
                          }));
                          void savePatch({ defaultSources: next });
                        }}
                      />
                    </td>
                    <td>
                      <strong>{src.label}</strong>
                      <div className="lit-mono" style={{ color: "var(--muted)" }}>
                        {src.id}
                      </div>
                    </td>
                    <td>{src.description}</td>
                    <td>
                      <div className="lit-chip-row">
                        <span className="lit-badge" data-tone="blue">
                          检索
                        </span>
                        {(livePlat?.capabilities.download ?? src.group !== "apikey") && (
                          <span className="lit-badge">下载</span>
                        )}
                        {(livePlat?.capabilities.fullText ||
                          src.id === "semantic_scholar" ||
                          src.id === "pmc") && (
                          <span className="lit-badge" data-tone="blue">
                            全文片段/SI
                          </span>
                        )}
                        {(livePlat?.capabilities.citations ||
                          src.id === "crossref" ||
                          src.id === "openalex" ||
                          src.id === "semantic_scholar") && (
                          <span className="lit-badge">引文</span>
                        )}
                      </div>
                    </td>
                    <td>
                      {src.requiresApiKey ? (
                        <span
                          className="lit-badge"
                          data-tone={keyReady ? "green" : "warning"}
                        >
                          {keyReady
                            ? `${src.apiKeyName} 已就绪`
                            : `需配置 ${src.apiKeyName}`}
                        </span>
                      ) : src.id === "cnki" ? (
                        <span
                          className="lit-badge"
                          data-tone={environment?.school.installed ? "green" : "warning"}
                        >
                          {environment?.school.installed ? "桌面扩展就绪" : "需桌面扩展"}
                        </span>
                      ) : (
                        <span className="lit-badge" data-tone="green">
                          免 Key 直连
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="lit-settings-grid">
        {/* 6. Download Directory, Concurrency, Timeout, OA SI & Sci-Hub Fallback */}
        <section className="lit-card" aria-label="下载目录、并发与补充材料设置">
          <h2 className="lit-section-title">
            <Icon name="import" size={16} />
            6. 下载目录、并发策略与开放获取 SI 设置
          </h2>

          <div className="lit-field">
            <label>本地文献与 SI 下载目录</label>
            <div className="lit-search-row">
              <input
                type="text"
                className="lit-input"
                style={{ flex: "1 1 200px", fontSize: 12 }}
                value={
                  blindReview.enabled
                    ? scrubPath(adapterDraft.downloadDirectory)
                    : adapterDraft.downloadDirectory
                }
                onChange={(e) =>
                  setAdapterDraft((p) => ({
                    ...p,
                    downloadDirectory: e.target.value,
                  }))
                }
                placeholder="默认保存在应用数据目录 LiteratureDownloads"
              />
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                disabled={!api}
                onClick={() => {
                  if (!api) return;
                  void api.pickDownloadDirectory().then((dir) => {
                    if (dir) {
                      void savePatch({ downloadDirectory: dir }, "下载保存目录已更新。");
                    }
                  });
                }}
              >
                浏览目录…
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-soft"
                disabled={!api}
                onClick={() =>
                  void savePatch(
                    { downloadDirectory: adapterDraft.downloadDirectory },
                    "下载目录已保存。",
                  )
                }
              >
                保存
              </button>
            </div>
          </div>

          <div className="lit-field-grid">
            <div className="lit-field">
              <label>下载队列并发模式（CNKI 始终强制串行）</label>
              <select
                className="lit-select"
                value={adapterDraft.concurrencyMode}
                onChange={(e) => {
                  const concurrencyMode = e.target.value as "serial" | "parallel";
                  void savePatch({ concurrencyMode });
                }}
              >
                <option value="serial">串行模式（1 篇/次，最稳健合规）</option>
                <option value="parallel">受控并行模式（适合 OA 批量拉取）</option>
              </select>
            </div>

            <div className="lit-field">
              <label>最大并行任务数 (1–4)</label>
              <input
                type="number"
                min={1}
                max={4}
                className="lit-input"
                value={adapterDraft.maxConcurrentDownloads}
                onChange={(e) => {
                  const maxConcurrentDownloads = Math.max(
                    1,
                    Math.min(4, Number(e.target.value) || 1),
                  );
                  void savePatch({ maxConcurrentDownloads });
                }}
              />
            </div>

            <div className="lit-field">
              <label>单任务命令超时秒数</label>
              <input
                type="number"
                min={20}
                max={600}
                className="lit-input"
                value={adapterDraft.timeoutSec}
                onChange={(e) => {
                  const timeoutSec = Math.max(
                    20,
                    Math.min(600, Number(e.target.value) || 90),
                  );
                  void savePatch({ timeoutSec });
                }}
              />
            </div>
          </div>

          <div>
            <div className="lit-toggle-row">
              <div>
                <strong style={{ fontSize: 12.5 }}>检索后自动交叉核验前排文献 DOI</strong>
                <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  调用权威注册库验证 DOI 真实性并标记年份/标题存疑记录
                </div>
              </div>
              <input
                type="checkbox"
                checked={adapterDraft.autoVerifyDoi}
                onChange={(e) => void savePatch({ autoVerifyDoi: e.target.checked })}
              />
            </div>

            <div className="lit-toggle-row">
              <div>
                <strong style={{ fontSize: 12.5 }}>
                  自动发现并关联开放获取补充材料 (Supporting Information / SI)
                </strong>
                <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  下载全文时自动检索 NCBI PMC 与 Springer Nature 官方开放获取 ESM 附件并联动至 Preview
                </div>
              </div>
              <input
                type="checkbox"
                checked={adapterDraft.discoverOaSupplements}
                onChange={(e) =>
                  void savePatch({ discoverOaSupplements: e.target.checked })
                }
              />
            </div>

            <div className="lit-toggle-row">
              <div>
                <strong style={{ fontSize: 12.5 }}>启用历史旧文献回退源开关 (Sci-Hub Fallback)</strong>
                <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  默认关闭；请严格遵守所在国家/地区及机构的版权法规与科研合规政策
                </div>
              </div>
              <input
                type="checkbox"
                checked={adapterDraft.useSciHubFallback}
                onChange={(e) =>
                  void savePatch({ useSciHubFallback: e.target.checked })
                }
              />
            </div>
          </div>
        </section>

        {/* 7. Zotero Linkage Configuration */}
        <section
          ref={zoteroCardRef}
          className="lit-card"
          aria-label="Zotero 联动参数配置"
        >
          <h2 className="lit-section-title">
            <Icon name="library" size={16} />
            7. Zotero 归档与期刊指标写入联动配置
          </h2>

          <div className="lit-toggle-row">
            <div>
              <strong style={{ fontSize: 12.5 }}>归档文献时默认随存 Supporting Information (SI)</strong>
              <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                将本地已下载或关联的补充材料一并作为子附件挂入目标 Zotero 条目
              </div>
            </div>
            <input
              type="checkbox"
              checked={zoteroSaveSi}
              onChange={(e) => {
                const val = e.target.checked;
                setZoteroSaveSi(val);
                if (api) {
                  void api
                    .setConfigKey("ZOTERO_SAVE_SUPPLEMENTS", val ? "true" : "false")
                    .then(() => onRefreshEnvironment());
                }
              }}
            />
          </div>

          <div className="lit-toggle-row">
            <div>
              <strong style={{ fontSize: 12.5 }}>归档时自动写入期刊影响因子与分区指标</strong>
              <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                需已配置 EASYSCHOLAR_KEY；所有写入仍会先在 Dry-Run 预览中展示明细
              </div>
            </div>
            <input
              type="checkbox"
              checked={zoteroWriteMetrics}
              onChange={(e) => {
                const val = e.target.checked;
                setZoteroWriteMetrics(val);
                if (api) {
                  void api
                    .setConfigKey("ZOTERO_WRITE_METRICS", val ? "true" : "false")
                    .then(() => onRefreshEnvironment());
                }
              }}
            />
          </div>

          <div className="lit-field-grid">
            <div className="lit-field">
              <label>首选写入分区标准</label>
              <select
                className="lit-select"
                value={zoteroMetricsZone}
                onChange={(e) => {
                  const zone = e.target.value;
                  setZoteroMetricsZone(zone);
                  if (api) {
                    void api
                      .setConfigKey("ZOTERO_METRICS_ZONE", zone)
                      .then(() => onRefreshEnvironment());
                  }
                }}
              >
                <option value="cas_upgraded">中科院升级版大类分区</option>
                <option value="jcr">JCR 分区 (Q1–Q4)</option>
                <option value="xr">新锐分区 (XR)</option>
              </select>
            </div>

            <div className="lit-field">
              <label>Zotero 目标写入字段</label>
              <select
                className="lit-select"
                value={zoteroImpactField}
                onChange={(e) => {
                  const field = e.target.value;
                  setZoteroImpactField(field);
                  if (api) {
                    void api
                      .setConfigKey("ZOTERO_METRICS_FIELD", field)
                      .then(() => onRefreshEnvironment());
                  }
                }}
              >
                <option value="extra">其它 (Extra) 字段（推荐兼容性最佳）</option>
                <option value="callNumber">索书号 (Call Number)</option>
                <option value="rights">权限 (Rights)</option>
              </select>
            </div>
          </div>
        </section>
      </div>

      {/* 8. Sanitized Execution Logs & Troubleshooting Report */}
      <section className="lit-card" aria-label="运行日志与故障诊断报告">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="terminal" size={16} />
              8. 脱敏命令执行日志与故障排查诊断 (`paper-search failures`)
            </h2>
            <p className="lit-section-sub">
              自动记录进程外 CLI 调用耗时与状态摘要（已脱敏任何密钥参数与敏感路径），支持一键提取失败任务诊断报告
            </p>
          </div>

          <div className="lit-chip-row">
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api}
              onClick={() => void onRefreshEnvironment()}
            >
              刷新日志
            </button>
            <button
              type="button"
              className="lit-btn lit-btn-sm lit-btn-soft"
              disabled={!api || loadingDiagnostics}
              onClick={() => {
                if (!api) return;
                setLoadingDiagnostics(true);
                void api
                  .failuresReport()
                  .then((txt) => setFailuresReportText(txt || "当前无失败任务诊断记录。"))
                  .catch((e) =>
                    setErrorMessage(e instanceof Error ? e.message : String(e)),
                  )
                  .finally(() => setLoadingDiagnostics(false));
              }}
            >
              {loadingDiagnostics ? "正在读取诊断…" : "查看下载失败诊断报告 (failures)"}
            </button>
          </div>
        </div>

        {(environment?.recentLogs.length ?? 0) === 0 ? (
          <div className="lit-card-subtle" style={{ fontSize: 12, color: "var(--muted)" }}>
            暂无近期 PaperSearch 命令执行记录。
          </div>
        ) : (
          <div className="lit-log-box">
            {environment!.recentLogs.map((log) => (
              <div key={log.id}>
                [{new Date(log.at).toLocaleTimeString()}]{" "}
                {log.ok ? "✓ OK" : "✗ ERR"} ({log.durationMs}ms){" "}
                {scrubPath(scrubText(log.command))} —{" "}
                {scrubPath(scrubText(log.summary))}
              </div>
            ))}
          </div>
        )}

        {failuresReportText !== undefined && (
          <div>
            <div className="lit-section-head" style={{ marginBottom: 4 }}>
              <strong style={{ fontSize: 12.5 }}>
                PaperSearch Failures 诊断报告：
              </strong>
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                onClick={() => setFailuresReportText(undefined)}
              >
                收起报告
              </button>
            </div>
            <pre className="lit-log-box">
              {scrubPath(scrubText(failuresReportText))}
            </pre>
          </div>
        )}
      </section>
    </>
  );
}
