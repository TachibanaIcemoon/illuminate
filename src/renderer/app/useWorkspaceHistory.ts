import { useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceID } from "../components/libraryState";

export interface WorkspaceLocation {
  workspace: WorkspaceID;
  projectID: string;
  folderID?: string;
  paperID?: string;
  query?: string;
  conversationID?: string;
  researchRunID?: string;
  projectOverview?: boolean;
  document?: { id: string; namespace: string; projectID: string };
}

const MAX_LOCATIONS = 100;

function locationKey(location: WorkspaceLocation): string {
  const { document } = location;
  return JSON.stringify([location.workspace, location.projectID, location.folderID, location.paperID, location.conversationID,
    location.researchRunID, location.projectOverview, document?.id, document?.namespace, document?.projectID]);
}

export function useWorkspaceHistory(
  location: WorkspaceLocation,
  ready: boolean,
  restore: (location: WorkspaceLocation) => void,
) {
  const [history, setHistory] = useState<{ locations: WorkspaceLocation[]; index: number }>({ locations: [], index: -1 });
  const traversing = useRef(false);

  useLayoutEffect(() => {
    if (!ready) return;
    const restored = traversing.current;
    traversing.current = false;
    setHistory((previous) => {
      const current = previous.locations[previous.index];
      if (current === location) return previous;
      if (current && (restored || locationKey(current) === locationKey(location))) {
        const locations = [...previous.locations];
        locations[previous.index] = location;
        return { locations, index: previous.index };
      }
      const locations = [...previous.locations.slice(0, previous.index + 1), location].slice(-MAX_LOCATIONS);
      return { locations, index: locations.length - 1 };
    });
  }, [ready, location, history.index]);

  const go = (offset: -1 | 1) => {
    const index = history.index + offset;
    const next = history.locations[index];
    if (!ready || !next) return;
    traversing.current = true;
    setHistory({ ...history, index });
    restore(next);
  };
  return {
    restore,
    canGoBack: ready && history.index > 0,
    canGoForward: ready && history.index >= 0 && history.index < history.locations.length - 1,
    back: () => go(-1),
    forward: () => go(1),
  };
}
