import { useEffect, useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  UniversityPortalSessionStatus,
} from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import type {
  WorkspaceProjectBarController,
  WorkspaceProjectBarProject,
} from "../modules/shared/WorkspaceProjectBar";

export interface UniversityPreset {
  id: string;
  name: string;
  portalUrl: string;
  proxyTemplate?: string;
}

export const UNIVERSITY_PORTAL_PRESETS: readonly UniversityPreset[] = [
  { id: "carsi", name: "CARSI 高校认证", portalUrl: "https://www.carsi.edu.cn/" },
  { id: "pku", name: "北京大学", portalUrl: "https://www.lib.pku.edu.cn/" },
  { id: "tsinghua", name: "清华大学", portalUrl: "https://lib.tsinghua.edu.cn/" },
  { id: "fudan", name: "复旦大学", portalUrl: "https://library.fudan.edu.cn/" },
  { id: "sjtu", name: "上海交通大学", portalUrl: "https://www.lib.sjtu.edu.cn/" },
  { id: "zju", name: "浙江大学", portalUrl: "https://libweb.zju.edu.cn/" },
  { id: "ustc", name: "中国科学技术大学", portalUrl: "https://lib.ustc.edu.cn/" },
  { id: "nju", name: "南京大学", portalUrl: "https://lib.nju.edu.cn/" },
  { id: "whu", name: "武汉大学", portalUrl: "https://www.lib.whu.edu.cn/" },
  { id: "hust", name: "华中科技大学", portalUrl: "https://www.lib.hust.edu.cn/" },
  { id: "sysu", name: "中山大学", portalUrl: "https://library.sysu.edu.cn/" },
  { id: "xjtu", name: "西安交通大学", portalUrl: "http://www.lib.xjtu.edu.cn/" },
  { id: "hit", name: "哈尔滨工业大学", portalUrl: "http://lib.hit.edu.cn/" },
];

export interface UniversityPortalBarProps {
  api?: LiteratureAPI;
  sessionStatus?: UniversityPortalSessionStatus;
  onSessionUpdated: (next: UniversityPortalSessionStatus) => void;
  projects?: WorkspaceProjectBarController;
  targetProjectId: string;
  onTargetProjectChange: (projectId: string) => void;
  onOpenProjectWorkspace?: (projectId: string) => void;
  onCreateProject?: () => void;
}

export function UniversityPortalBar({
  api,
  sessionStatus,
  onSessionUpdated,
  projects,
  targetProjectId,
  onTargetProjectChange,
  onOpenProjectWorkspace,
  onCreateProject,
}: UniversityPortalBarProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = (text: string) => anonymizeText(text, blindReview);
  const scrubPath = (path: string) => anonymizePath(path, blindReview);

  const [configOpen, setConfigOpen] = useState(false);
  const [schoolName, setSchoolName] = useState(sessionStatus?.schoolName ?? "");
  const [portalUrl, setPortalUrl] = useState(
    sessionStatus?.portalUrl ?? UNIVERSITY_PORTAL_PRESETS[0].portalUrl,
  );
  const [proxyTemplate, setProxyTemplate] = useState(
    sessionStatus?.proxyTemplate ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string>();

  useEffect(() => {
    if (!sessionStatus) return;
    if (sessionStatus.schoolName) setSchoolName(sessionStatus.schoolName);
    if (sessionStatus.portalUrl) setPortalUrl(sessionStatus.portalUrl);
    setProxyTemplate(sessionStatus.proxyTemplate ?? "");
  }, [sessionStatus]);

  const activeProjects: readonly WorkspaceProjectBarProject[] = (
    projects?.projects ?? []
  ).filter((p) => !p.archivedAt);
  const selectedProject = activeProjects.find((p) => p.id === targetProjectId);

  const handleSelectPreset = (presetId: string) => {
    if (presetId === "custom") {
      setConfigOpen(true);
      return;
    }
    const preset = UNIVERSITY_PORTAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSchoolName(preset.name);
    setPortalUrl(preset.portalUrl);
    if (api?.saveUniversityPortal) {
      void api
        .saveUniversityPortal({
          schoolName: preset.name,
          portalUrl: preset.portalUrl,
        })
        .then(onSessionUpdated)
        .catch(() => undefined);
    }
  };

  const handleOpenLogin = async () => {
    if (!api?.openUniversityLogin) {
      setFeedback("请在桌面客户端中打开高校登录窗口。");
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      const next = await api.openUniversityLogin({
        schoolName: schoolName.trim() || "高校图书馆",
        portalUrl: portalUrl.trim() || "https://www.carsi.edu.cn/",
        proxyTemplate: proxyTemplate.trim() || undefined,
      });
      onSessionUpdated(next);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!api?.saveUniversityPortal) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const next = await api.saveUniversityPortal({
        schoolName: schoolName.trim(),
        portalUrl: portalUrl.trim(),
        proxyTemplate: proxyTemplate.trim() || undefined,
      });
      onSessionUpdated(next);
      setConfigOpen(false);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    if (!api?.logoutUniversitySession) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const next = await api.logoutUniversitySession();
      onSessionUpdated(next);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const matchedPreset = UNIVERSITY_PORTAL_PRESETS.find(
    (p) => p.portalUrl.toLowerCase() === portalUrl.trim().toLowerCase(),
  );

  return (
    <section
      className="lg-card lit-univ-bar"
      aria-label="高校账号与项目下载栏"
      style={{
        width: "min(980px, 100%)",
        margin: "0 auto",
        padding: "8px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px 12px",
        }}
      >
        {/* Left: Compact University Login */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
          }}
        >
          <span
            title={
              sessionStatus?.loggedIn
                ? `已授权 ${sessionStatus.authenticatedDomains.length || sessionStatus.cookieCount} 个学术域名`
                : "登录学校官网或图书馆账号后可自动批量下载订阅全文"
            }
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: sessionStatus?.loggedIn
                ? "var(--signal-green)"
                : "var(--muted)",
              marginInline: "2px 2px",
            }}
          />

          <select
            className="lit-select"
            aria-label="选择高校入口"
            style={{ height: 30, fontSize: 12.5, paddingInline: 8 }}
            value={matchedPreset?.id ?? "custom"}
            onChange={(e) => handleSelectPreset(e.target.value)}
          >
            {UNIVERSITY_PORTAL_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {scrub(preset.name)}
              </option>
            ))}
            <option value="custom">自定义高校网址…</option>
          </select>

          <button
            type="button"
            className={
              sessionStatus?.loggedIn
                ? "button secondary-button compact-button"
                : "button primary-button compact-button"
            }
            disabled={busy}
            onClick={() => void handleOpenLogin()}
          >
            <Icon name="library" size={13} />
            {sessionStatus?.windowOpen
              ? "登录窗口"
              : sessionStatus?.loggedIn
                ? "已登录 · 打开门户"
                : "高校账号登录"}
          </button>

          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            title="自定义学校官网 / WebVPN 地址"
            aria-label="门户设置"
            onClick={() => setConfigOpen((v) => !v)}
          >
            <Icon name="settings" size={13} />
          </button>

          {sessionStatus?.loggedIn && (
            <button
              type="button"
              className="button secondary-button compact-button"
              disabled={busy}
              onClick={() => void handleLogout()}
            >
              退出
            </button>
          )}
        </div>

        {/* Right: Target Project Selector */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span
            style={{
              fontSize: 12,
              color: "var(--muted)",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Icon name="folder" size={13} />
            下载至
          </span>

          <select
            className="lit-select"
            aria-label="选择论文批量下载的目标项目"
            style={{
              minWidth: 130,
              maxWidth: 200,
              height: 30,
              fontSize: 12.5,
              fontWeight: 560,
            }}
            value={targetProjectId}
            onChange={(e) => onTargetProjectChange(e.target.value)}
          >
            {activeProjects.length > 0 ? (
              activeProjects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {scrub(proj.name)}
                </option>
              ))
            ) : (
              <option value="default-workspace">默认工作区</option>
            )}
          </select>

          {onOpenProjectWorkspace && (
            <button
              type="button"
              className="icon-button"
              style={{ width: 28, height: 28 }}
              title={
                selectedProject?.localFolderPath
                  ? `保存至 ${scrubPath(selectedProject.localFolderPath)}\\Literature`
                  : "查看项目文献"
              }
              aria-label="打开目标项目"
              onClick={() => onOpenProjectWorkspace(targetProjectId)}
            >
              <Icon name="chevron" size={13} />
            </button>
          )}

          {onCreateProject && (
            <button
              type="button"
              className="icon-button"
              style={{ width: 28, height: 28, fontSize: 15 }}
              title="新建项目"
              aria-label="新建项目"
              onClick={onCreateProject}
            >
              ＋
            </button>
          )}
        </div>
      </div>

      {configOpen && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: 8,
            paddingTop: 6,
            borderTop: "1px solid var(--line)",
            alignItems: "end",
          }}
        >
          <input
            className="lit-input"
            style={{ height: 31, fontSize: 12.5 }}
            value={schoolName}
            onChange={(e) => setSchoolName(e.target.value)}
            placeholder="学校名称"
            aria-label="学校名称"
          />
          <input
            className="lit-input"
            style={{ height: 31, fontSize: 12.5 }}
            value={portalUrl}
            onChange={(e) => setPortalUrl(e.target.value)}
            placeholder="官网 / WebVPN 网址 (https://...)"
            aria-label="学校官网网址"
          />
          <input
            className="lit-input"
            style={{ height: 31, fontSize: 12.5 }}
            value={proxyTemplate}
            onChange={(e) => setProxyTemplate(e.target.value)}
            placeholder="代理模板 (选填，如 https://.../login?url={url})"
            aria-label="代理模板"
          />
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="button primary-button compact-button"
              disabled={busy || !portalUrl.trim()}
              onClick={() => void handleSaveConfig()}
            >
              保存
            </button>
            <button
              type="button"
              className="button secondary-button compact-button"
              disabled={busy}
              onClick={() => void handleOpenLogin()}
            >
              登录
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          style={{
            fontSize: 12,
            color: "var(--graphite)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
          role="status"
        >
          <span>{scrub(feedback)}</span>
          <button
            type="button"
            style={{
              border: 0,
              background: "transparent",
              color: "var(--muted)",
              cursor: "pointer",
            }}
            onClick={() => setFeedback(undefined)}
          >
            ✕
          </button>
        </div>
      )}
    </section>
  );
}
