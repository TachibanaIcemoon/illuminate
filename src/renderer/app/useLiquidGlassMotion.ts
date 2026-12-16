import { useEffect } from "react";

/**
 * Lightweight, zero-rerender pointer tracking for macOS 26 Tahoe Liquid Glass
 * specular highlights. Updates CSS custom properties on `document.documentElement`
 * inside `requestAnimationFrame` so glass rims and cards catch light naturally.
 */
export function useLiquidGlassMotion(): void {
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const root = document.documentElement;
    let rafId = 0;
    let latestX = window.innerWidth * 0.45;
    let latestY = window.innerHeight * 0.25;

    const commit = () => {
      rafId = 0;
      root.style.setProperty("--lg-pointer-x", `${Math.round(latestX)}px`);
      root.style.setProperty("--lg-pointer-y", `${Math.round(latestY)}px`);
    };

    const handlePointerMove = (event: PointerEvent) => {
      latestX = event.clientX;
      latestY = event.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(commit);
      }
    };

    commit();
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);
}
