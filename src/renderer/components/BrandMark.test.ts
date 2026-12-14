import { createCanvas, Path2D } from "@napi-rs/canvas";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandMark } from "./BrandMark";
import { ribbonWing } from "./brandArtwork";

describe("BrandMark", () => {
  it("renders one fourfold ribbon with a white light source by default", () => {
    const html = renderToStaticMarkup(createElement(BrandMark));
    expect(html).toContain('data-variant="icon"');
    expect(html).toContain('aria-label="illuminate"');
    expect(html.match(/class="brand-wing"/g)).toHaveLength(4);
    for (const turn of [0, 90, 180, 270]) {
      expect(html).toContain(`rotate(${turn} 80 80)`);
    }
    expect(html).toMatch(/class="brand-source"[^>]+fill="#FFFFFF"/);
  });

  it("leaves an opening with narrow tips before the white light appears", () => {
    const ctx = createCanvas(160, 160).getContext("2d");
    const wing = new Path2D(ribbonWing);
    // One quadrant of the fourfold mark, before the source is painted.
    expect(ctx.isPointInPath(wing, 80, 80)).toBe(false);
    expect(ctx.isPointInPath(wing, 81, 69)).toBe(false);
    expect(ctx.isPointInPath(wing, 91, 79)).toBe(false);
    expect(ctx.isPointInPath(wing, 84, 76)).toBe(false);
    expect(ctx.isPointInPath(wing, 88, 72)).toBe(true);
    expect(ctx.isPointInPath(wing, 80, 60)).toBe(true);
  });

  it.each(["icon", "lockup", "appicon", "status-pill"] as const)(
    "rotates the star and wings together from an upright rest position in %s", (variant) => {
      const html = renderToStaticMarkup(createElement(BrandMark, { variant }));
      expect(html).toMatch(/<\/defs><g class="brand-symbol">(?:<g transform="[^"]+"><path class="brand-wing"[^>]*><\/path><\/g>){4}<path class="brand-source"[^>]*><\/path><\/g><\/svg>/);
      const path = html.match(/class="brand-source" d="([^"]+)"/)?.[1] ?? "";
      const tips = path.split("C").map(segment => segment.match(/\d+(?:\.\d+)?/g)?.slice(-2).map(Number));
      expect(tips).toEqual([[80, 44], [116, 80], [80, 116], [44, 80], [80, 44]]);
      expect([...html.matchAll(/rotate\((-?\d+) 80 80\)/g)].map(match => Number(match[1]))).toEqual([0, 90, 180, 270]);
    },
  );

  it("keeps gradients local to each instance and shows the lowercase wordmark", () => {
    const html = renderToStaticMarkup(createElement(Fragment, null,
      createElement(BrandMark, { variant: "lockup" }),
      createElement(BrandMark, { variant: "appicon" }),
      createElement(BrandMark, { variant: "status-pill", message: "正在处理谱图…" }),
    ));
    const ids = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(html.split(`url(#${id})`)).toHaveLength(5);
    expect(html.match(/>illuminate<\/strong>/g)).toHaveLength(2);
    expect(html).toContain("正在处理谱图…");
  });
});
