import { useEffect, useRef, useState } from "react";
import { APP_NAME, APP_TAGLINE, BRAND_ASSET } from "../../shared/brand";

import type {
  Preferences,
  Provider,
  ProviderConfiguration,
} from "../../shared/models";
import { Icon } from "./Icon";

type SettingsTab = "general" | "models" | "data";

interface SettingsDialogProps {
  preferences: Preferences;
  paperCount: number;
  appVersion: string;
  isPreview: boolean;
  isDataPreview?: boolean;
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

const providerDefaults: Record<Provider, ProviderConfiguration> = {
  openai: { baseURL: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  claude: {
    baseURL: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
  },
  deepseek: {
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  ollama: { baseURL: "http://localhost:11434/v1", model: "qwen3:8b" },
};

export function SettingsDialog({
  preferences,
  paperCount,
  appVersion,
  isPreview,
  isDataPreview = false,
  onClose,
  onReadCredential,
  onRevealDataFolder,
  onSave,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<SettingsTab>("general");
  const [draft, setDraft] = useState<Preferences>(() => clonePreferences(preferences));
  const [apiKey, setAPIKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const provider = draft.provider;
  const configuration =
    draft.configurations[provider] ?? providerDefaults[provider];

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setAPIKey("");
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
    setDraft((current) => ({
      ...current,
      configurations: {
        ...current.configurations,
        [provider]: { ...(current.configurations[provider] ?? providerDefaults[provider]), ...next },
      },
    }));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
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
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const save = async () => {
    setError(undefined);
    if (!configuration.model.trim()) {
      setTab("models");
      setError("请填写模型名称。");
      return;
    }

    try {
      const url = new URL(configuration.baseURL);
      if (!url.protocol.startsWith("http")) throw new Error();
    } catch {
      setTab("models");
      setError("请输入有效的 HTTP 或 HTTPS API 地址。");
      return;
    }

    setSaving(true);
    try {
      await onSave(draft, apiKey.trim());
      onClose();
    } catch (saveError) {
      setError(toErrorMessage(saveError));
    } finally {
      setSaving(false);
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
      <div className="settings-window">
        <header className="settings-header">
          <div>
            <h1 id="settings-title">设置</h1>
            <p>管理阅读偏好、模型连接和本地资料库。</p>
          </div>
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
            <SettingsTabButton
              label="通用"
              icon="settings"
              active={tab === "general"}
              onClick={() => setTab("general")}
            />
            <SettingsTabButton
              label="AI 模型"
              icon="spark"
              active={tab === "models"}
              onClick={() => setTab("models")}
            />
            <SettingsTabButton
              label="资料库与关于"
              icon="library"
              active={tab === "data"}
              onClick={() => setTab("data")}
            />
          </nav>

          <form
            className="settings-content"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {tab === "general" ? (
              <GeneralSettings draft={draft} setDraft={setDraft} />
            ) : tab === "models" ? (
              <ModelSettings
                draft={draft}
                configuration={configuration}
                apiKey={apiKey}
                setDraft={setDraft}
                setAPIKey={setAPIKey}
                updateConfiguration={updateConfiguration}
              />
            ) : (
              <DataSettings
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
              <button className="button primary-button" disabled={saving} type="submit">
                {saving ? "正在保存…" : "保存设置"}
              </button>
            </footer>
          </form>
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
        <p>阅读背景保持清晰，深色模式使用中性 Windows 灰。</p>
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
    </div>
  );
}

function ModelSettings({
  draft,
  configuration,
  apiKey,
  setDraft,
  setAPIKey,
  updateConfiguration,
}: {
  draft: Preferences;
  configuration: ProviderConfiguration;
  apiKey: string;
  setDraft: React.Dispatch<React.SetStateAction<Preferences>>;
  setAPIKey: (value: string) => void;
  updateConfiguration: (next: Partial<ProviderConfiguration>) => void;
}) {
  return (
    <div className="settings-section">
      <SettingsHeading title="AI 模型" description="配置论文分析使用的模型服务。" />
      <div className="form-group">
        <label>
          <span>服务商</span>
          <select
            value={draft.provider}
            onChange={(event) => {
              const provider = event.currentTarget.value as Provider;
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
            spellCheck={false}
          />
        </label>
        <label>
          <span>模型名称</span>
          <input
            value={configuration.model}
            onChange={(event) => updateConfiguration({ model: event.currentTarget.value })}
            spellCheck={false}
          />
        </label>
        <label>
          <span>{draft.provider === "ollama" ? "API Key（可选）" : "API Key"}</span>
          <input
            type="password"
            value={apiKey}
            onChange={(event) => setAPIKey(event.currentTarget.value)}
            autoComplete="off"
          />
        </label>
        <p>凭据由 Windows 系统加密。执行 AI 分析时，所选上下文会发送到配置的模型地址。</p>
      </div>
    </div>
  );
}

function DataSettings({
  paperCount,
  appVersion,
  isPreview,
  isDataPreview,
  onRevealDataFolder,
}: {
  paperCount: number;
  appVersion: string;
  isPreview: boolean;
  isDataPreview: boolean;
  onRevealDataFolder: () => Promise<void>;
}) {
  return (
    <div className="settings-section">
      <div className="illuminate-about">
        <img className="illuminate-logo" src={BRAND_ASSET} alt="" width="62" height="62" />
        <div><h2>{APP_NAME}</h2><p>{APP_TAGLINE}</p></div>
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
  icon: "settings" | "spark" | "library";
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button data-active={active} onClick={onClick} type="button">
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
