import { useRef } from "react";

/** Follow documents created by this conversation; manual selection starts a new scope. */
export function useStructureAssistantScope(
  projectID: string,
  selectedID: string,
) {
  const binding = useRef({ projectID, selectedID, serial: 0, following: "" });
  const current = binding.current;
  if (current.projectID !== projectID || current.selectedID !== selectedID) {
    if (current.projectID !== projectID || current.following !== selectedID)
      current.serial++;
    current.projectID = projectID;
    current.selectedID = selectedID;
    current.following = "";
  }
  const scope = `${projectID}:${current.serial}`;
  return {
    scope,
    follow: (id: string) => {
      binding.current.following = id;
    },
    reset: () => {
      binding.current.serial++;
      binding.current.following = "";
    },
    assert: (signal: AbortSignal) => {
      if (
        signal.aborted ||
        `${binding.current.projectID}:${binding.current.serial}` !== scope
      )
        throw new DOMException("项目或结构已切换", "AbortError");
    },
  };
}

