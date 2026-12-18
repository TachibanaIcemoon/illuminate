import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import {
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  type LiteratureDrawHandoffPayload,
} from "../../../../shared/literature/advancedLookupContracts";
import { consumeLiteratureDrawHandoff } from "../../../../shared/literature/pdfTableOcsr";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DrawCheminfoInspectorPanel } from "../../../chemistry/DrawCheminfoInspectorPanel";
import { DrawSynthesisAndProsePanel } from "../../../chemistry/DrawSynthesisAndProsePanel";
import { EXPLORE_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyReactioWorkspace = lazy(() =>
  import("../../../chemistry/ReactioWorkspace").then((mod) => ({
    default: mod.ReactioWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  EXPLORE_MODULES.find((item) => item.id === "draw")!;

export interface DrawModuleWorkspaceProps extends WorkspaceModuleChromeProps {
  className?: string;
  request?: {
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  };
}

const DRAW_HANDOFF_STYLE_ID = "illuminate-draw-literature-handoff-styles";

const DRAW_HANDOFF_STYLES = `
.draw-module-layout {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.draw-module-canvas-host {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.draw-literature-handoff-banner {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin: 8px 9px 0;
  padding: 9px 13px;
  border: 1px solid color-mix(in srgb, var(--system-blue) 28%, var(--line));
  border-radius: 13px;
  background: color-mix(in srgb, var(--surface) 84%, var(--system-blue-soft));
  backdrop-filter: blur(18px) saturate(145%);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, #ffffff 62%, transparent),
    var(--shadow-low);
  color: var(--ink);
  font-size: 12.5px;
}

.draw-literature-handoff-main {
  display: flex;
  flex: 1 1 360px;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px 10px;
  min-width: 0;
}

.draw-literature-handoff-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--system-blue) 35%, var(--line));
  background: var(--system-blue-soft);
  color: var(--system-blue-strong);
  font-size: 11.5px;
  font-weight: 650;
  white-space: nowrap;
}

.draw-literature-handoff-formula {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--graphite);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.draw-literature-handoff-ref {
  color: var(--graphite);
  font-size: 12px;
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.draw-literature-handoff-smiles-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.draw-literature-handoff-code {
  display: inline-block;
  max-width: min(520px, 68vw);
  padding: 3px 8px;
  border-radius: 7px;
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: all;
}

.draw-literature-handoff-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}

.draw-literature-handoff-btn {
  display: inline-flex;
  min-height: 29px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 11px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}

.draw-literature-handoff-btn:hover {
  background: var(--hover);
  border-color: color-mix(in srgb, var(--system-blue) 42%, var(--line-strong));
}

.draw-literature-handoff-btn-primary {
  border-color: var(--system-blue);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--system-blue) 92%, #ffffff),
    var(--system-blue-strong)
  );
  color: #ffffff;
  box-shadow: 0 2px 5px rgb(23 105 224 / 20%);
}

.draw-literature-handoff-btn-primary:hover {
  background: var(--system-blue-strong);
  border-color: var(--system-blue-strong);
  color: #ffffff;
}

.draw-literature-handoff-copied {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--signal-green) 42%, var(--line));
  background: color-mix(in srgb, var(--signal-green) 14%, var(--surface));
  color: var(--signal-green);
  font-size: 11.5px;
  font-weight: 640;
  white-space: nowrap;
}
`;

function ensureDrawHandoffStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(DRAW_HANDOFF_STYLE_ID)) return;
  const styleEl = document.createElement("style");
  styleEl.id = DRAW_HANDOFF_STYLE_ID;
  styleEl.textContent = DRAW_HANDOFF_STYLES;
  document.head.appendChild(styleEl);
}

function copySmilesToClipboard(smilesText: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(smilesText)
      .then(() => true)
      .catch(() => fallbackCopyText(smilesText));
  }
  return Promise.resolve(fallbackCopyText(smilesText));
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function DrawModuleWorkspace({
  className = "workspace-drawing",
  request,
  ...chrome
}: DrawModuleWorkspaceProps) {
  ensureDrawHandoffStyles();

  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;

  const [drawHandoff, setDrawHandoff] =
    useState<LiteratureDrawHandoffPayload | null>(
      () => consumeLiteratureDrawHandoff() ?? null,
    );
  const [copiedSmiles, setCopiedSmiles] = useState(false);

  useEffect(() => {
    const pending = consumeLiteratureDrawHandoff();
    if (pending) {
      setDrawHandoff(pending);
      setCopiedSmiles(false);
    }
    if (typeof window === "undefined") return;
    const handleDrawHandoff = (event: Event) => {
      const incoming =
        consumeLiteratureDrawHandoff() ??
        (event as CustomEvent<LiteratureDrawHandoffPayload | undefined>).detail;
      if (incoming) {
        setDrawHandoff(incoming);
        setCopiedSmiles(false);
      }
    };
    window.addEventListener(
      ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
      handleDrawHandoff,
    );
    return () => {
      window.removeEventListener(
        ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
        handleDrawHandoff,
      );
    };
  }, []);

  const primarySmiles =
    drawHandoff?.reactionSmiles?.trim() || drawHandoff?.smiles.trim() || "";

  const handleCopySmiles = useCallback(async () => {
    if (!primarySmiles) return;
    const ok = await copySmilesToClipboard(primarySmiles);
    if (ok) {
      setCopiedSmiles(true);
      setTimeout(() => setCopiedSmiles(false), 2600);
    }
  }, [primarySmiles]);

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      categoryLabel="探索"
      chrome={chrome}
    >
      <div className="draw-module-layout">
        {drawHandoff && (
          <div
            className="draw-literature-handoff-banner"
            data-testid="draw-literature-handoff-banner"
            role="region"
            aria-label="文献结构式 SMILES 传入横幅"
          >
            <div className="draw-literature-handoff-main">
              <span className="draw-literature-handoff-pill">
                {drawHandoff.reactionSmiles ? "文献反应式 OCSR" : "文献化学结构 OCSR"}
              </span>
              <strong>{drawHandoff.label}</strong>
              {drawHandoff.molecularFormula && (
                <span className="draw-literature-handoff-formula">
                  {drawHandoff.molecularFormula}
                </span>
              )}
              <span
                className="draw-literature-handoff-ref"
                title={`${drawHandoff.sourceRef} · ${drawHandoff.paperTitle}`}
              >
                {drawHandoff.sourceRef}
                {drawHandoff.paperTitle ? ` · ${drawHandoff.paperTitle}` : ""}
              </span>
              <div className="draw-literature-handoff-smiles-group">
                {drawHandoff.reactionSmiles ? (
                  <>
                    <code
                      className="draw-literature-handoff-code"
                      title={drawHandoff.reactionSmiles}
                      data-testid="draw-literature-reaction-smiles"
                    >
                      {drawHandoff.reactionSmiles}
                    </code>
                    {drawHandoff.smiles &&
                      drawHandoff.smiles !== drawHandoff.reactionSmiles && (
                        <code
                          className="draw-literature-handoff-code"
                          title={drawHandoff.smiles}
                          data-testid="draw-literature-smiles"
                        >
                          {drawHandoff.smiles}
                        </code>
                      )}
                  </>
                ) : (
                  <code
                    className="draw-literature-handoff-code"
                    title={drawHandoff.smiles}
                    data-testid="draw-literature-smiles"
                  >
                    {drawHandoff.smiles}
                  </code>
                )}
              </div>
            </div>

            <div className="draw-literature-handoff-actions">
              {copiedSmiles && (
                <span className="draw-literature-handoff-copied" role="status">
                  ✓ 已复制，可在画板粘贴
                </span>
              )}
              <button
                type="button"
                className="draw-literature-handoff-btn draw-literature-handoff-btn-primary"
                data-testid="draw-literature-copy-smiles"
                onClick={() => void handleCopySmiles()}
              >
                复制 SMILES 粘贴至画板
              </button>
              <button
                type="button"
                className="draw-literature-handoff-btn"
                data-testid="draw-literature-dismiss-banner"
                aria-label="关闭文献结构式传入提示"
                onClick={() => setDrawHandoff(null)}
              >
                关闭
              </button>
            </div>
          </div>
        )}

        <div className="draw-module-canvas-host">
          <Suspense
            fallback={
              <div className="workspace-empty-state" role="status">
                正在打开 Draw 工作区…
              </div>
            }
          >
            <LazyReactioWorkspace
              key={effectiveProjectID}
              projectID={effectiveProjectID}
              className={className}
              request={request}
            />
          </Suspense>
        </div>

        <details
          style={{
            flex: "0 0 auto",
            margin: "0 9px 8px",
            padding: "7px 12px",
            borderRadius: 12,
            border: "1px solid rgba(37, 99, 235, 0.18)",
            background: "rgba(255, 255, 255, 0.88)",
            maxHeight: "46vh",
            overflowY: "auto",
          }}
        >
          <summary
            style={{
              cursor: "pointer",
              fontSize: 12.5,
              fontWeight: 650,
              color: "#1e3a8a",
            }}
          >
            化学信息学 · ADME 类药性 · Karplus 构象 · 光催化/拔氢碱匹配与 JOC 实验表征段落生成台
          </summary>
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 10 }}>
            <DrawCheminfoInspectorPanel
              initialSmiles={drawHandoff?.smiles}
              defaultCollapsed={false}
            />
            <DrawSynthesisAndProsePanel defaultExpanded={false} />
          </div>
        </details>
      </div>
    </WorkspaceModuleShell>
  );
}

export default DrawModuleWorkspace;
