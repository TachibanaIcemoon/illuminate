import { useEffect, useState } from "react";
import { BrandMark } from "./BrandMark";
import "../styles/splash.css";

const sessionKey = "illuminate:splash-shown";
const reducedMotion = "(prefers-reduced-motion: reduce)";

interface SplashTransitionProps {
  kind: "loading" | "ready" | "error";
  replay?: boolean;
}

function skipAnimation(replay: boolean) {
  if (typeof window === "undefined" || import.meta.env.MODE === "test" || window.navigator.webdriver) {
    return true;
  }
  if (window.matchMedia(reducedMotion).matches) return true;
  if (replay) return false;
  if (new URLSearchParams(window.location.search).get("dataPreview") === "1") return true;
  try {
    return window.sessionStorage.getItem(sessionKey) === "1";
  } catch {
    return false;
  }
}

export function SplashTransition({ kind, replay = false }: SplashTransitionProps) {
  const [finished, setFinished] = useState(() => skipAnimation(replay));

  useEffect(() => {
    if (finished || kind === "loading") return;
    if (kind === "error") {
      setFinished(true);
      return;
    }

    // Commit the session flag after mounting, never in a StrictMode initializer.
    try {
      window.sessionStorage.setItem(sessionKey, "1");
    } catch {
      // A storage policy can block sessionStorage. Component state still prevents repeats.
    }
    const motion = window.matchMedia(reducedMotion);
    const finish = () => setFinished(true);
    if (motion.matches) finish();
    motion.addEventListener("change", finish);
    // animationend can be lost when a hidden window suspends its animations.
    const watchdog = window.setTimeout(finish, 2200);
    return () => {
      window.clearTimeout(watchdog);
      motion.removeEventListener("change", finish);
    };
  }, [kind, finished]);

  if (finished || kind !== "ready") return null;

  return (
    <div
      className="splash-transition"
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setFinished(true);
      }}
    >
      <BrandMark variant="lockup" />
    </div>
  );
}
