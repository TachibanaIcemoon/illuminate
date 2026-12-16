import { useRef, type ReactNode } from "react";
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
  project,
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
  project?: ReactNode;
  actions?: ReactNode;
}) {
  const navigationLabel = compact ? "展开侧栏" : "收起侧栏";
  const blindActive = Boolean(blindReviewMode);
  const menuPopoverRef = useRef<HTMLDivElement>(null);

  return (
    <header className="window-toolbar" data-compact={compact} aria-label="窗口工具栏">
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
          <Icon name="panel" size={16} />
        </button>
        <button
          type="button"
          className="icon-button window-back"
          title="后退"
          aria-label="后退"
          disabled={!canGoBack}
          onClick={onBack}
        >
          <Icon name="chevron" size={15} />
        </button>
        <button
          type="button"
          className="icon-button"
          title="前进"
          aria-label="前进"
          disabled={!canGoForward}
          onClick={onForward}
        >
          <Icon name="chevron" size={15} />
        </button>

        {onShowMenu && (
          <>
            <button
              type="button"
              className="icon-button window-menu-trigger"
              title="应用菜单"
              aria-label="应用菜单"
              popoverTarget="window-app-menu"
              onClick={(e) => {
                const pop = menuPopoverRef.current;
                if (!pop) return;
                const rect = e.currentTarget.getBoundingClientRect();
                pop.style.left = `${Math.max(8, rect.left)}px`;
                pop.style.top = `${rect.bottom + 6}px`;
              }}
            >
              <span style={{ fontSize: 15, lineHeight: 1, letterSpacing: 1 }}>⋯</span>
            </button>
            <div
              id="window-app-menu"
              popover="auto"
              ref={menuPopoverRef}
              className="window-menu-popover"
              role="menu"
              aria-label="应用菜单"
            >
              {(Object.keys(windowMenuLabels) as WindowMenuRequest["section"][]).map(
                (section) => (
                  <button
                    key={section}
                    type="button"
                    role="menuitem"
                    onClick={(e) => {
                      const bounds = e.currentTarget.getBoundingClientRect();
                      menuPopoverRef.current?.hidePopover();
                      onShowMenu({ section, x: bounds.right + 4, y: bounds.top });
                    }}
                  >
                    {windowMenuLabels[section]}
                  </button>
                ),
              )}
            </div>
          </>
        )}
      </div>

      {project}

      {(onToggleBlindReview || actions) && (
        <div className="window-toolbar-actions" role="group" aria-label="当前工作区操作">
          {onToggleBlindReview && (
            <button
              type="button"
              className="icon-button"
              aria-label={blindActive ? "盲审脱敏已开启" : "盲审脱敏"}
              data-active={blindActive}
              aria-pressed={blindActive}
              title={blindActive ? "关闭盲审脱敏" : "开启盲审脱敏"}
              onClick={onToggleBlindReview}
            >
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 24 24"
                width={15}
                height={15}
                fill={blindActive ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth={1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 2.8 4.5 6v5.6c0 5 3.2 8.9 7.5 10.1 4.3-1.2 7.5-5.1 7.5-10.1V6L12 2.8Z" />
              </svg>
            </button>
          )}
          {actions}
        </div>
      )}
    </header>
  );
}
