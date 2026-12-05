import type { ReactNode } from "react";
import { windowMenuLabels, type WindowMenuRequest } from "../../shared/windowMenu";
import { Icon } from "./Icon";

export function WindowToolbar({ compact, canGoBack, canGoForward, onToggleNavigation, onBack, onForward, onShowMenu, actions }: {
  compact: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  onToggleNavigation(): void;
  onBack(): void;
  onForward(): void;
  onShowMenu?: (request: WindowMenuRequest) => void;
  actions?: ReactNode;
}) {
  const navigationLabel = compact ? "展开侧栏" : "收起侧栏";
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
      {actions && <div className="window-toolbar-actions" role="group" aria-label="当前工作区操作">{actions}</div>}
    </header>
  );
}
