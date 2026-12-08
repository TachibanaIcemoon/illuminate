import type { ReactNode } from "react";
import { windowMenuLabels, type WindowMenuRequest } from "../../shared/windowMenu";
import { Icon } from "./Icon";

export function WindowToolbar({
  compact,
  canGoBack,
  canGoForward,
  onToggleNavigation,
  onBack,
  onForward,
  onShowMenu,
  blindReviewMode,
  onToggleBlindReview,
  actions,
}: {
  compact: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  onToggleNavigation(): void;
  onBack(): void;
  onForward(): void;
  onShowMenu?: (request: WindowMenuRequest) => void;
  blindReviewMode?: boolean;
  onToggleBlindReview?: () => void;
  actions?: ReactNode;
}) {
  const navigationLabel = compact ? "展开侧栏" : "收起侧栏";
  const blindActive = Boolean(blindReviewMode);
  return (
    <header className="window-toolbar" aria-label="窗口工具栏">
      <div className="window-toolbar-controls">
        <button
          type="button"
          className="icon-button"
          title={navigationLabel}
          aria-label={navigationLabel}
          aria-controls="main-navigation"
          aria-expanded={!compact}
          onClick={onToggleNavigation}
        >
          <Icon name="panel" size={17} />
        </button>
        <button type="button" className="icon-button window-back" title="后退" aria-label="后退"
          disabled={!canGoBack} onClick={onBack}>
          <Icon name="chevron" size={16} />
        </button>
        <button type="button" className="icon-button" title="前进" aria-label="前进"
          disabled={!canGoForward} onClick={onForward}>
          <Icon name="chevron" size={16} />
        </button>
      </div>
      {onShowMenu && (
        <nav className="window-menus" aria-label="应用菜单">
          {(Object.keys(windowMenuLabels) as WindowMenuRequest["section"][]).map((section) => (
            <button key={section} type="button" className="window-menu-button" aria-haspopup="menu"
              onMouseDown={(event) => event.preventDefault()}
              onClick={({ currentTarget }) => {
                const bounds = currentTarget.getBoundingClientRect();
                onShowMenu({ section, x: bounds.left, y: bounds.bottom });
              }}>
              {windowMenuLabels[section]}
            </button>
          ))}
        </nav>
      )}
      {(onToggleBlindReview || actions) && (
        <div className="window-toolbar-actions" role="group" aria-label="当前工作区操作">
          {onToggleBlindReview && (
            <button
              type="button"
              className="blind-review-toolbar-pill"
              data-active={blindActive}
              aria-pressed={blindActive}
              title={
                blindActive
                  ? "竞赛盲审脱敏模式已开启：已自动隐藏本地系统用户名路径与敏感单位/姓名词条（点击可切换）"
                  : "一键开启竞赛盲审脱敏模式（用于竞赛录屏与论文截图）"
              }
              onClick={onToggleBlindReview}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                height: "26px",
                padding: "0 10px",
                borderRadius: "999px",
                border: blindActive
                  ? "1px solid color-mix(in srgb, var(--signal-green) 48%, var(--line))"
                  : "1px solid var(--line-strong)",
                background: blindActive
                  ? "var(--signal-green-soft)"
                  : "color-mix(in srgb, var(--surface) 75%, transparent)",
                color: blindActive ? "var(--signal-green)" : "var(--graphite)",
                font: "inherit",
                fontSize: "11.5px",
                fontWeight: blindActive ? 650 : 540,
                lineHeight: 1,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 24 24"
                width={13}
                height={13}
                fill={blindActive ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth={1.9}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 2.8 4.5 6v5.6c0 5 3.2 8.9 7.5 10.1 4.3-1.2 7.5-5.1 7.5-10.1V6L12 2.8Z" />
                {blindActive && (
                  <path
                    d="m8.8 12.2 2.2 2.2 4.4-4.5"
                    fill="none"
                    stroke="var(--surface)"
                    strokeWidth={2.2}
                  />
                )}
              </svg>
              <span>{blindActive ? "盲审脱敏已开启" : "盲审脱敏"}</span>
            </button>
          )}
          {actions}
        </div>
      )}
    </header>
  );
}
