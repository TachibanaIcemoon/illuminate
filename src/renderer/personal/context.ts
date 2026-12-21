import { createContext, useContext, useLayoutEffect } from "react";
import type { ConversationContext, ResearchAgentMode } from "../research/types";
import type { PersonalTool } from "./definitions";

export type Origin = {
  threadID?: string;
  mode?: ResearchAgentMode;
  source?: ConversationContext;
  consumed?(): void;
  onSave?(item: PersonalTool): void;
  onLaunch?(): void;
};
export interface PersonalAPI {
  projectID: string;
  tools: PersonalTool[];
  ids: string[];
  favorites: string[];
  readOnlyScopes: Set<symbol>;
  toggle(id: string): void;
  create(description?: string, origin?: Origin): void;
  edit(item: PersonalTool, origin?: Origin): void;
  use(item: PersonalTool, origin?: Origin, values?: Map<string, string>): void;
  fromChat(text: string, origin: Origin): boolean;
  openBuiltin(id: string): void;
  orderChanged(order: string[]): void;
}
export const PersonalContext = createContext<PersonalAPI | null>(null);
export const usePersonal = () => useContext(PersonalContext);
// A new, unsent conversation can already be in read-only mode. A launcher
// opened over it must respect that choice even before a thread exists.
export function usePersonalMode(projectID: string, mode: ResearchAgentMode, active = true) {
  const api = usePersonal();
  const scopes = api?.projectID === projectID ? api.readOnlyScopes : undefined;
  useLayoutEffect(() => {
    if (!active || mode !== "readOnly" || !scopes) return;
    const token = Symbol();
    scopes.add(token);
    return () => {
      scopes.delete(token);
    };
  }, [active, mode, scopes, projectID]);
  return api?.projectID === projectID ? api : null;
}
