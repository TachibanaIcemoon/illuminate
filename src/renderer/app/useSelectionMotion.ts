import { useCallback, useRef } from "react";

// Attach this ref to the selected button only. Measure both buttons after layout
// so the marker also tracks variable-width labels and a resized sidebar.
export function useSelectionMotion(axis: "x" | "y") {
  const previous = useRef<HTMLButtonElement | null>(null);

  return useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const from = previous.current;
    previous.current = button;
    if (
      !from || from === button || from.parentElement !== button.parentElement ||
      !from.isConnected || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) return;

    const oldBox = from.getBoundingClientRect();
    const newBox = button.getBoundingClientRect();
    if (!oldBox.width || !newBox.width) return;

    // A wrapped tab row gets a local fade instead of a sweep across other controls.
    const dx = oldBox.left + oldBox.width / 2 - newBox.left - newBox.width / 2;
    const dy = oldBox.top + oldBox.height / 2 - newBox.top - newBox.height / 2;
    if (axis === "x" && Math.abs(dy) > newBox.height / 2) return;
    const origin = axis === "x" ? `translateX(${dx}px)` : `translateY(${dy}px)`;
    button.style.setProperty("--selection-origin", origin);
    return () => { button.style.removeProperty("--selection-origin"); };
  }, [axis]);
}
