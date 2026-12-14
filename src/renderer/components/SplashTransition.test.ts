import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SplashTransition } from "./SplashTransition";

function render(kind: "loading" | "ready" | "error", replay = false) {
  return renderToStaticMarkup(createElement(SplashTransition, { kind, replay }));
}

describe("SplashTransition", () => {
  beforeEach(() => {
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("window", {
      navigator: { webdriver: false },
      matchMedia: () => ({ matches: false }),
      location: { search: "" },
      sessionStorage: { getItem: () => null },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("only covers the ready workspace, never the loading or recovery controls", () => {
    expect(render("loading")).toBe("");
    expect(render("error", true)).toBe("");
    expect(render("ready")).toContain('class="splash-transition"');
    expect(render("ready")).toContain("illuminate");
  });

  it("skips both initial playback and replay when reduced motion is requested", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    expect(render("ready")).toBe("");
    expect(render("ready", true)).toBe("");
  });

  it("only replays on request within a session", () => {
    window.sessionStorage.getItem = () => "1";
    expect(render("ready")).toBe("");
    expect(render("ready", true)).toContain('class="splash-transition"');
  });

  it("skips playback under automation", () => {
    vi.stubEnv("MODE", "test");
    expect(render("ready")).toBe("");
    vi.stubEnv("MODE", "production");
    Object.defineProperty(window.navigator, "webdriver", { value: true });
    expect(render("ready")).toBe("");
  });
});
