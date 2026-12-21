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
  project,
  actions,
  panelControls,
  assistantControl,
}: {
  compact: boolean;
  panelControls?: ReactNode;
  assistantControl?: ReactNode;
  canGoBack: boolean;
  canGoForward: boolean;
  onToggleNavigation?(): void;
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
  return (
    <header className="window-toolbar" data-compact={compact} aria-label="窗口工具栏">
      <div className="window-toolbar-controls">
        {panelControls}
        {onToggleNavigation && <button
          type="button"
          className="icon-button"
          title={navigationLabel}
          aria-label={navigationLabel}
          aria-controls="main-navigation"
          aria-expanded={!compact}
          onClick={onToggleNavigation}
        >
          <Icon name="panel" size={17} />
        </button>}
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
          <button type="button" className="icon-button app-menu-button" aria-label="应用菜单" title="应用菜单"
            popoverTarget="window-menu-panel"><Icon name="menu" size={17}/></button>
          <div id="window-menu-panel" popover="auto">
            {(Object.keys(windowMenuLabels) as WindowMenuRequest["section"][]).map(section => (
              <button key={section} type="button" onClick={event=>{
                const {left,top}=event.currentTarget.getBoundingClientRect();
                event.currentTarget.parentElement?.hidePopover();
                onShowMenu({section,x:left,y:top});
              }}>{windowMenuLabels[section]}<Icon name="chevron" size={13}/></button>
            ))}
          </div>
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
      {project}
      {(onToggleBlindReview || actions || assistantControl) && (
        <div className="window-toolbar-actions" role="group" aria-label="当前工作区操作">
          {onToggleBlindReview && (
            <button
              type="button"
              className="blind-review-toolbar-pill"
              aria-label={blindActive ? "盲审脱敏已开启" : "盲审脱敏"}
              data-active={blindActive}
              aria-pressed={blindActive}
              title={
                blindActive
                  ? "关闭盲审脱敏。当前在支持的界面隐藏用户名、部分高校名称与自定义词条。"
                  : "盲审脱敏 · 截图或录屏时，在支持的界面隐藏用户名、部分高校名称与自定义词条。"
              }
              onClick={onToggleBlindReview}
            >
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 24 24"
                width={16}
                height={16}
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
              {blindActive && <span>盲审脱敏已开启</span>}
            </button>
          )}
          {actions}
          {assistantControl}
        </div>
      )}
    </header>
  );
}
