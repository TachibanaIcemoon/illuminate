import { createContext, useContext, useLayoutEffect } from "react";
import type { ConversationContext, ConversationContextKind } from "./types";

export const WorkspaceResearchSource = createContext<
  ((source: ConversationContext | undefined) => void) | undefined
>(undefined);

export function useWorkspaceResearchSource(
  kind: ConversationContextKind,
  sourceID: string | undefined,
  title: string | undefined,
  namespace: string,
): void {
  const report = useContext(WorkspaceResearchSource);
  useLayoutEffect(() => {
    if (!report || !sourceID || !title) return;
    report({ kind, sourceID, title, namespace });
    return () => report(undefined);
  }, [report, kind, sourceID, title, namespace]);
}
