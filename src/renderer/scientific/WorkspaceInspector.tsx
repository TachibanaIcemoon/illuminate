import type { ReactNode } from "react";

export type InspectorPanel = "assistant" | "parameters";

export function WorkspaceInspector({
  panel,
  onPanel,
  assistant,
  children,
}: {
  panel: InspectorPanel;
  onPanel: (panel: InspectorPanel) => void;
  assistant: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside className="numeric-tools">
      <div className="numeric-inspector-tabs" aria-label="右侧工具">
        <button
          type="button"
          data-active={panel === "assistant"}
          aria-pressed={panel === "assistant"}
          onClick={() => onPanel("assistant")}
        >
          助手
        </button>
        <button
          type="button"
          data-active={panel === "parameters"}
          aria-pressed={panel === "parameters"}
          onClick={() => onPanel("parameters")}
        >
          参数
        </button>
      </div>
      <div className="numeric-inspector-panel" hidden={panel !== "assistant"}>
        {assistant}
      </div>
      <div className="numeric-inspector-panel" hidden={panel !== "parameters"}>
        {children}
      </div>
    </aside>
  );
}
