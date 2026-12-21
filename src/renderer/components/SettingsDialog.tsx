import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  formatBlindReviewTerms,
  parseBlindReviewTerms,
} from "../../shared/anonymize";
import { APP_NAME, APP_TAGLINE } from "../../shared/brand";
import {
  providerDefaults,
  type Preferences,
  type Provider,
  type ProviderConfiguration,
} from "../../shared/models";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icon";

const ExtensionSettings = lazy(()=>import("./ExtensionSettings"));
const TutorialPanel = lazy(() => import("../tutorials/TutorialPanel"));
const CampusAccountPanel = lazy(() => import("../literature/CampusAccountPanel"));

import { ShortcutSettings } from "./ShortcutSettings";
import { SoftwareUpdate, type Updates } from "./SoftwareUpdate";
import { shortcutMatches } from "../app/shortcuts";
type SettingsTab = "extensions" | "general" | "models" | "campus" | "tutorials" | "data" | "shortcuts" | "updates";

interface ConnectionTestStatus {
  kind: "success" | "error";
  message: string;
}

interface SettingsDialogProps {
  project?:{id:string;name:string};
  updates?: Updates;
  initialTab?: SettingsTab;
  preferences: Preferences;
  paperCount: number;
  appVersion: string;
  isPreview: boolean;
  isDataPreview?: boolean;
  onReplaySplash: () => void;
  onClose: () => void;
  onReadCredential: (provider: Provider) => Promise<string>;
  onRevealDataFolder: () => Promise<void>;
  onSave: (preferences: Preferences, apiKey: string) => Promise<void>;
}

const providers: Array<{ id: Provider; label: string }> = [
  { id: "openai", label: "OpenAI" },
  { id: "claude", label: "Claude" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "ollama", label: "Ollama" },
];

const providerModelPresets: Readonly<Record<Provider, readonly string[]>> = {
  deepseek: ["deepseek-chat", "deepseek-reasoner"],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1-mini"],
  claude: ["claude-sonnet-4-5", "claude-sonnet-4-20250514"],
  ollama: ["qwen2.5:14b", "llama3.1:8b", "qwen3:8b"],
};

export function SettingsDialog({
  initialTab = "general",project,
  updates,
  preferences,
  paperCount,
  appVersion,
  isPreview,
  isDataPreview = false,
  onReplaySplash,
  onClose: unmount,
  onReadCredential,
  onRevealDataFolder,
  onSave,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [filterSettings,findSetting]=useState("");
  const categories:[SettingsTab,string,Parameters<typeof SettingsTabButton>[0]["icon"],string][]=[
    ["general","通用","settings","盲审 脱敏 隐私 主题 外观 助手 身份 字体 语言 阅读 偏好 颜色 深色 浅色"],
    ["shortcuts","快捷键","keyboard","语音 输入 识别 空格 按键 录音 唤醒 键盘 听写 标签页 按住"],
    ["models","AI 模型","spark","deepseek openai claude ollama 服务商 key api 密钥 连接 地址 推理"],
    ["extensions","工具扩展","grid","MCP 服务 插件 工具 运行 脚本 Python Node.js stdio"],
    ["campus","WebVPN","shield","大学 认证 高校 登录 机构 文献 下载 CARSI 校园 VPN 检索 联网 学校账号"],
    ["tutorials","使用教程","book","帮助 示例 文档 操作 指南 快速入门"],
    ["updates","软件更新","refresh","升级 安装 渠道 下载 新版 版本"],
    ["data","资料库与关于","library","数据 路径 本地 存储 缓存 关于"]
  ];
  const visibleTabs=categories.filter(([,title,,terms])=>filterSettings.trim().toLowerCase().split(/\s+/).every(s=>(title+" "+terms).toLowerCase().includes(s)));
  const [draft, setDraft] = useState<Preferences>(() => clonePreferences(preferences));
  const [apiKey, setAPIKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<ConnectionTestStatus>();
  const [error, setError] = useState<string>();

  useEffect(()=>setTab(initialTab),[initialTab]);
  const provider = draft.provider;
  const configuration =
    draft.configurations[provider] ?? providerDefaults[provider];

  useEffect(() => {
    mountedRef.current = true;
    closeButtonRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setAPIKey("");
    setTestStatus(undefined);
    onReadCredential(provider)
      .then((value) => {
        if (!cancelled) setAPIKey(value);
      })
      .catch(() => {
        if (!cancelled) setAPIKey("");
      });
    return () => {
      cancelled = true;
    };
  }, [onReadCredential, provider]);

  const updateConfiguration = (next: Partial<ProviderConfiguration>) => {
    setTestStatus(undefined);
    setError(undefined);
    setDraft((current) => ({
      ...current,
      configurations: {
        ...current.configurations,
        [provider]: { ...(current.configurations[provider] ?? providerDefaults[provider]), ...next },
      },
    }));
  };

  const handleAPIKeyChange = (value: string) => {
    setTestStatus(undefined);
    setError(undefined);
    setAPIKey(value);
  };

  const onClose = () => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.inert) return;
    dialog.inert = true;
    const fade = dialog.getAnimations().find((animation) =>
      animation instanceof CSSTransition && animation.transitionProperty === "opacity"
    );
    if (!fade) {
      unmount();
      return;
    }
    const finish = () => { if (mountedRef.current) unmount(); };
    void fade.finished.then(finish, finish);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (tab === "tutorials" && shortcutMatches("find",event.nativeEvent,true)) {
      event.preventDefault();
      event.stopPropagation();
      const search = dialogRef.current?.querySelector<HTMLInputElement>(".tutorial-search input");
      search?.focus();
      search?.select();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    );
    const visible = focusable.filter((element) => element.getClientRects().length > 0);
    const first = visible[0];
    const last = visible.at(-1);
    if (!first || !last) return;

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const validateAndPrepareDraft = (): Preferences | undefined => {
    const trimmedModel = configuration.model.trim();
    const trimmedBaseURL = configuration.baseURL.trim();
    if (!trimmedModel) {
      setTab("models");
      setError("请填写模型名称。");
      return undefined;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedBaseURL);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new Error();
      }
    } catch {
      setTab("models");
      setError("请输入有效的 HTTP 或 HTTPS API 地址。");
      return undefined;
    }

    if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      setTab("models");
      setError("API 根地址不能包含凭据、查询参数或片段。");
      return undefined;
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    const isLoopback =
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]";
    if (parsedUrl.protocol !== "https:" && !(parsedUrl.protocol === "http:" && isLoopback)) {
      setTab("models");
      setError("远程 AI 服务必须使用 HTTPS API 地址。");
      return undefined;
    }

    const persistedConfig: ProviderConfiguration = {
      ...(configuration.contextTokens ? {contextTokens:configuration.contextTokens} : {}),
      baseURL: trimmedBaseURL,
      model: trimmedModel,
    };
    return {
      ...draft,
      configurations: {
        ...draft.configurations,
        [provider]: persistedConfig,
      },
    };
  };

  const save = async () => {
    setError(undefined);
    const nextDraft = validateAndPrepareDraft();
    if (!nextDraft) return;
    setDraft(nextDraft);

    setSaving(true);
    try {
      await onSave(nextDraft, apiKey.trim());
      if (mountedRef.current) onClose();
    } catch (saveError) {
      if (mountedRef.current) setError(toErrorMessage(saveError));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const testConnection = async () => {
    setError(undefined);
    setTestStatus(undefined);
    const nextDraft = validateAndPrepareDraft();
    if (!nextDraft) return;
    setDraft(nextDraft);

    const activeConfig = nextDraft.configurations[provider] ?? providerDefaults[provider];
    const trimmedKey = apiKey.trim();
    setTesting(true);
    try {
      const desktopAI = typeof window !== "undefined" ? window.illuminate?.ai : undefined;
      if (desktopAI) {
        await onSave(nextDraft, trimmedKey);
        const startedAt = performance.now();
        await desktopAI.generate(
          "You are a connectivity check assistant.",
          [{ role: "user", content: "Reply with OK" }],
          32,
        );
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        if (mountedRef.current) {
          setTestStatus({
            kind: "success",
            message: `连接成功 · ${activeConfig.model} (${latencyMs} ms)`,
          });
        }
      } else {
        const startedAt = performance.now();
        const response = await fetch("/__illuminate-local/hplc/ai-generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            system: "You are a connectivity check assistant.",
            messages: [{ role: "user", content: "Reply with OK" }],
            maxTokens: 32,
            sessionConfig: {
              provider,
              baseURL: activeConfig.baseURL,
              model: activeConfig.model,
              apiKey: trimmedKey,
            },
          }),
        });
        if (!response.headers.get("content-type")?.includes("application/json")) {
          throw new Error("当前为浏览器预览模式，请在桌面端或本地服务连接后测试模型。");
        }
        const payload = (await response.json()) as {
          text?: string;
          model?: string;
          error?: string;
        };
        if (!response.ok) {
          throw new Error(payload.error || `连接测试失败（HTTP ${response.status}）。`);
        }
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        if (mountedRef.current) {
          setTestStatus({
            kind: "success",
            message: `连接成功 · ${payload.model || activeConfig.model} (${latencyMs} ms)`,
          });
        }
      }
    } catch (testError) {
      if (mountedRef.current) {
        setTestStatus({
          kind: "error",
          message: formatConnectionTestError(testError, provider),
        });
      }
    } finally {
      if (mountedRef.current) setTesting(false);
    }
  };

  return (
    <dialog
      className="settings-dialog"
      open
      ref={dialogRef}
      aria-labelledby="settings-title"
      onKeyDown={handleKeyDown}
    >
      <div className="settings-window" data-tutorials={tab === "tutorials" || undefined}>
        <header className="settings-header">
          <div>
            <h1 id="settings-title">设置</h1>
            <p className="settings-caption">{tab==="extensions"?"在当前项目中管理本地工具和脚本。":tab === "tutorials" ? "查看操作步骤、界面示例与常见问题。" : tab==="shortcuts" ? "自定义键位与语音输入。" : tab==="updates" ? "版本、下载与更新渠道。" : tab==="campus" ? "管理学校登录与文献检索。" : "管理阅读偏好、模型连接和本地资料库。"}</p>
          </div>
          <label className="settings-filter"><Icon name="search" size={15}/><input type="search" value={filterSettings} placeholder="搜索设置" aria-label="搜索设置"
            onChange={e=>findSetting(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&visibleTabs.length){e.preventDefault();setTab(visibleTabs[0][0]);findSetting("");}if(e.key==="Escape"&&filterSettings){e.preventDefault();e.stopPropagation();findSetting("");}}}/></label>
          <button
            className="icon-button"
            onClick={onClose}
            ref={closeButtonRef}
            type="button"
          >
            <Icon name="close" size={16} />
            <span className="sr-only">关闭设置</span>
          </button>
        </header>

        <div className="settings-layout">
          <nav className="settings-tabs" aria-label="设置分类">
            {visibleTabs.map(([id,label,icon])=><SettingsTabButton key={id} label={label} icon={icon} active={tab===id} onClick={()=>{setTab(id);findSetting("")}}/>)}
            {visibleTabs.length===0&&<small>未匹配到设置项</small>}
          </nav>

          {tab==="extensions"?(
            <Suspense fallback={<p className="settings-section">读取工具扩展…</p>}>
              <ExtensionSettings key={project?.id} project={project}/>
            </Suspense>
          ):tab === "campus" ? (
            <Suspense fallback={<p className="settings-section" role="status">正在读取账号状态…</p>}>
              <CampusAccountPanel close={onClose}/>
            </Suspense>
          ) : tab === "tutorials" ? (
            <Suspense fallback={<p className="settings-section" role="status">正在打开使用教程…</p>}>
              <TutorialPanel />
            </Suspense>
          ) : (
            <form
              className="settings-content"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              {tab === "general" ? (
                <GeneralSettings draft={draft} setDraft={setDraft} />
              ) : tab==="shortcuts" ? (
                <ShortcutSettings draft={draft} setDraft={setDraft}/>
              ) : tab==="updates" && updates ? (
                <SoftwareUpdate updates={updates} version={appVersion} draft={draft} setDraft={setDraft}/>
              ) : tab === "models" ? (
                <ModelSettings
                  draft={draft}
                  configuration={configuration}
                  apiKey={apiKey}
                  testing={testing}
                  saving={saving}
                  testStatus={testStatus}
                  setDraft={setDraft}
                  setAPIKey={handleAPIKeyChange}
                  updateConfiguration={updateConfiguration}
                  onTestConnection={() => void testConnection()}
                  onResetStatus={() => {
                    setTestStatus(undefined);
                    setError(undefined);
                  }}
                />
              ) : (
                <DataSettings
                  onReplaySplash={onReplaySplash}
                  paperCount={paperCount}
                  appVersion={appVersion}
                  isPreview={isPreview}
                  isDataPreview={isDataPreview}
                  onRevealDataFolder={onRevealDataFolder}
                />
              )}

              {error && (
                <div className="settings-error" role="alert">
                  <Icon name="warning" size={16} />
                  {error}
                </div>
              )}

              <footer className="settings-footer">
                <button
                  className="button secondary-button"
                  onClick={onClose}
                  type="button"
                >
                  取消
                </button>
                <button className="button primary-button" disabled={saving || testing} type="submit">
                  {saving ? "正在保存…" : "保存设置"}
                </button>
              </footer>
            </form>
          )}
        </div>
      </div>
    </dialog>
  );
}

function GeneralSettings({
  draft,
  setDraft,
}: {
  draft: Preferences;
  setDraft: React.Dispatch<React.SetStateAction<Preferences>>;
}) {
  const blindReviewEnabled = Boolean(draft.blindReviewMode);
  const [blindTermsText, setBlindTermsText] = useState(() =>
    formatBlindReviewTerms(draft.blindReviewTerms),
  );

  return (
    <div className="settings-section">
      <SettingsHeading title="通用" description="调整界面与后续 AI 输出方式。" />
      <div className="form-group">
        <label>
          <span>外观</span>
          <select
            value={draft.appearance}
            onChange={(event) => {
              const appearance = event.currentTarget.value as Preferences["appearance"];
              setDraft((current) => ({
                ...current,
                appearance,
              }));
            }}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <p>可以选择冰白、深海蓝，或跟随系统切换外观。</p>
      </div>
      <div className="form-group">
        <label>
          <span>读者身份</span>
          <select
            value={draft.readerLevel}
            onChange={(event) => {
              const readerLevel = event.currentTarget.value;
              setDraft((current) => ({
                ...current,
                readerLevel,
              }));
            }}
          >
            <option value="undergraduate">大学生 · 通俗解释</option>
            <option value="researcher">研究者 · 专业解读</option>
            <option value="reviewer">审稿人 · 严谨评估</option>
          </select>
        </label>
        <label>
          <span>AI 输出语言</span>
          <select
            value={draft.outputLanguage}
            onChange={(event) => {
              const outputLanguage = event.currentTarget.value as Preferences["outputLanguage"];
              setDraft((current) => ({
                ...current,
                outputLanguage,
              }));
            }}
          >
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </label>
        <p>这些选项用于新生成的内容，已有分析保持不变。</p>
      </div>
      <div
        className="form-group"
        style={{
          padding: "14px 16px",
          borderRadius: "var(--radius-medium)",
          border: blindReviewEnabled
            ? "1px solid color-mix(in srgb, var(--signal-green) 46%, var(--line))"
            : "1px solid var(--line)",
          background: blindReviewEnabled
            ? "color-mix(in srgb, var(--signal-green-soft) 55%, var(--surface))"
            : "color-mix(in srgb, var(--surface) 70%, transparent)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
          }}
        >
          <h3>盲审脱敏</h3>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: "999px",
              fontSize: "11px",
              fontWeight: 600,
              color: blindReviewEnabled ? "var(--signal-green)" : "var(--graphite)",
              background: blindReviewEnabled
                ? "var(--signal-green-soft)"
                : "var(--hover)",
            }}
          >
            {blindReviewEnabled ? "盲审保护已启用" : "未启用"}
          </span>
        </div>
        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "10px",
            gridTemplateColumns: "none",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={blindReviewEnabled}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setDraft((current) => ({
                ...current,
                blindReviewMode: checked,
              }));
            }}
            style={{
              width: "16px",
              height: "16px",
              marginTop: "2px",
              padding: 0,
              flex: "0 0 auto",
              accentColor: "var(--signal-green)",
              cursor: "pointer",
            }}
          />
          <span style={{ lineHeight: 1.5 }}>
            在支持的界面隐藏本机用户名路径、部分高校名称和自定义词条
          </span>
        </label>
        <label
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: "6px",
          }}
        >
          <span>
            自定义脱敏词条（学校简称、指导教师、参赛学生姓名、设备编号等，用逗号或换行分隔）
          </span>
          <textarea
            rows={3}
            value={blindTermsText}
            placeholder="例如：校名简称、导师姓名、参赛队员姓名、实验室房间号或设备标签"
            onChange={(event) => {
              const nextRaw = event.currentTarget.value;
              setBlindTermsText(nextRaw);
              const parsed = parseBlindReviewTerms(nextRaw);
              setDraft((current) => ({
                ...current,
                blindReviewTerms: parsed,
              }));
            }}
            style={{
              width: "100%",
              minWidth: 0,
              minHeight: "66px",
              padding: "7px 9px",
              border: "1px solid var(--line-strong)",
              borderRadius: "var(--radius-small)",
              background: "var(--surface)",
              color: "var(--ink)",
              font: "inherit",
              fontSize: "12px",
              lineHeight: 1.5,
              resize: "vertical",
            }}
          />
        </label>
        <p style={{ margin: 0 }}>
          用于匿名评审、截图或录屏。原文件保持不变，导出内容和发送给 AI 的信息仍需自行核对。
        </p>
      </div>
    </div>
  );
}

function ModelSettings({
  draft,
  configuration,
  apiKey,
  testing,
  saving,
  testStatus,
  setDraft,
  setAPIKey,
  updateConfiguration,
  onTestConnection,
  onResetStatus,
}: {
  draft: Preferences;
  configuration: ProviderConfiguration;
  apiKey: string;
  testing: boolean;
  saving: boolean;
  testStatus?: ConnectionTestStatus;
  setDraft: React.Dispatch<React.SetStateAction<Preferences>>;
  setAPIKey: (value: string) => void;
  updateConfiguration: (next: Partial<ProviderConfiguration>) => void;
  onTestConnection: () => void;
  onResetStatus: () => void;
}) {
  const datalistId = `settings-model-presets-${draft.provider}`;
  const presets = providerModelPresets[draft.provider];
  return (
    <div className="settings-section">
      <SettingsHeading title="AI 模型" description="桌面端访问在线模型时沿用系统代理设置。localhost 和本机回环地址直连。" />
      <div className="form-group">
        <label>
          <span>服务商</span>
          <select
            value={draft.provider}
            onChange={(event) => {
              const provider = event.currentTarget.value as Provider;
              onResetStatus();
              setDraft((current) => ({
                ...current,
                provider,
              }));
            }}
          >
            {providers.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </label>
        <label>
          <span>API 根地址</span>
          <input
            type="url"
            value={configuration.baseURL}
            onChange={(event) => updateConfiguration({ baseURL: event.currentTarget.value })}
            placeholder={providerDefaults[draft.provider].baseURL}
            spellCheck={false}
          />
        </label>
        <label>
          <span>模型名称</span>
          <input
            list={datalistId}
            value={configuration.model}
            onChange={(event) => updateConfiguration({ model: event.currentTarget.value })}
            placeholder={providerDefaults[draft.provider].model}
            spellCheck={false}
          />
        </label>
        <label>
          <span>上下文窗口（含回复）</span>
          <select aria-label="上下文窗口" value={configuration.contextTokens ?? ""}
            onChange={event=>updateConfiguration({contextTokens:Number(event.currentTarget.value)||undefined})}>
            <option value="">自动估算</option>
            {[8,16,32,64,128,256].map(k=><option key={k} value={k*1024}>{k}K tokens</option>)}
          </select>
        </label>
        <label>
          <span>{draft.provider === "ollama" ? "API Key（可选）" : "API Key"}</span>
          <input
            type="password"
            value={apiKey}
            onChange={(event) => setAPIKey(event.currentTarget.value)}
            placeholder={draft.provider === "deepseek" ? "sk-...（留空可回退读取环境变量 DEEPSEEK_API_KEY）" : ""}
            autoComplete="off"
          />
        </label>
        <p>
          凭据由 Windows 系统加密。推荐模型：{presets.slice(0, 2).join("、")}。
        </p>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
            marginTop: "2px",
          }}
        >
          <button
            className="button secondary-button"
            disabled={saving || testing}
            onClick={onTestConnection}
            type="button"
          >
            <Icon name="spark" size={15} />
            {testing ? "正在测试…" : "测试连接"}
          </button>
          {testStatus && (
            <div
              role={testStatus.kind === "error" ? "alert" : "status"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "5px 10px",
                borderRadius: "var(--radius-small)",
                fontSize: "12px",
                border:
                  testStatus.kind === "success"
                    ? "1px solid color-mix(in srgb, var(--signal-green) 42%, var(--line))"
                    : "1px solid color-mix(in srgb, var(--warning) 42%, var(--line))",
                color: testStatus.kind === "success" ? "var(--signal-green)" : "var(--warning)",
                background:
                  testStatus.kind === "success"
                    ? "var(--signal-green-soft)"
                    : "var(--warning-soft)",
              }}
            >
              <Icon name={testStatus.kind === "success" ? "check" : "warning"} size={14} />
              <span>{testStatus.message}</span>
            </div>
          )}
        </div>
      </div>
      <datalist id={datalistId}>
        {presets.map((modelName) => (
          <option key={modelName} value={modelName} />
        ))}
      </datalist>
    </div>
  );
}

function DataSettings({
  onReplaySplash,
  paperCount,
  appVersion,
  isPreview,
  isDataPreview,
  onRevealDataFolder,
}: {
  onReplaySplash: () => void;
  paperCount: number;
  appVersion: string;
  isPreview: boolean;
  isDataPreview: boolean;
  onRevealDataFolder: () => Promise<void>;
}) {
  return (
    <div className="settings-section">
      <div className="illuminate-about">
        <BrandMark variant="appicon" />
        <div><h2 className="brand-wordmark">{APP_NAME}</h2><p>{APP_TAGLINE}</p></div>
        <button className="button secondary-button replay-splash" type="button" onClick={onReplaySplash}>
          <Icon name="refresh" size={14} />重播启动动效
        </button>
      </div>
      <dl className="data-summary">
        <div><dt>论文数量</dt><dd>{paperCount} 篇</dd></div>
        <div><dt>应用版本</dt><dd>V{appVersion}</dd></div>
        <div><dt>运行模式</dt><dd>{isPreview ? "浏览器预览" : isDataPreview ? "Windows 数据预览" : "Windows 桌面"}</dd></div>
      </dl>
      <div className="form-group">
        <h3>本地资料库</h3>
        <p>论文、研究数据和反应项目保存在 illuminate 数据目录。</p>
        <button
          className="button secondary-button"
          disabled={isPreview}
          onClick={() => void onRevealDataFolder()}
          type="button"
        >
          <Icon name="folder" size={16} /> 在文件资源管理器中显示
        </button>
      </div>
    </div>
  );
}

function SettingsTabButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: "grid" | "settings" | "spark" | "library" | "book" | "shield" | "keyboard" | "refresh";
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button data-active={active} aria-pressed={active} onClick={onClick} type="button">
      <Icon name={icon} size={17} /> {label}
    </button>
  );
}

function SettingsHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="settings-section-heading">
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

function clonePreferences(preferences: Preferences): Preferences {
  return {
    ...preferences,
    ...(preferences.blindReviewTerms === undefined
      ? {}
      : { blindReviewTerms: [...preferences.blindReviewTerms] }),
    configurations: Object.fromEntries(
      Object.entries(preferences.configurations).map(([key, value]) => [
        key,
        value ? { ...value } : value,
      ]),
    ),
  };
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "设置未能保存，请重试。";
}

function formatConnectionTestError(error: unknown, provider: Provider): string {
  const raw = error instanceof Error
    ? error.message.trim().replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, "")
    : "连接测试失败，请检查配置后重试。";
  if (/保存 API Key/.test(raw)) {
    if (provider === "deepseek") {
      return "请先输入 DeepSeek API Key（或在系统环境变量中配置 DEEPSEEK_API_KEY）。";
    }
    if (provider === "openai") {
      return "请先输入 OpenAI API Key（或配置环境变量 OPENAI_API_KEY）。";
    }
    if (provider === "claude") {
      return "请先输入 Anthropic API Key（或配置环境变量 ANTHROPIC_API_KEY）。";
    }
  }
  if (/HTTP 404/.test(raw)) {
    return `${raw} 请检查 API 根地址（例如 ${providerDefaults[provider].baseURL}）和模型名称是否正确。`;
  }
  if (/HTTP 400/.test(raw)) {
    return `${raw} 请确认模型名称（推荐 ${providerModelPresets[provider].slice(0, 2).join(" / ")}）受当前接口支持。`;
  }
  return raw;
}
