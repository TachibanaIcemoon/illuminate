import { describe, expect, it } from "vitest";

import {
  documentGraphTheme,
  graphNameHash,
  graphNodeColor,
  resolveGraphTheme,
} from "./graphTheme";

describe("graph theme", () => {
  it("follows a valid html theme before the OS preference", () => {
    expect(documentGraphTheme(" DARK ")).toBe("dark");
    expect(documentGraphTheme("auto")).toBeNull();
    expect(resolveGraphTheme("system", "light", true)).toBe("light");
    expect(resolveGraphTheme("system", null, true)).toBe("dark");
    expect(resolveGraphTheme("dark", "light", false)).toBe("dark");
  });

  it("assigns stable palette colours by concept name", () => {
    expect(graphNameHash("NMR")).toBe(graphNameHash("NMR"));
    expect(graphNodeColor("NMR", "light")).toMatch(/^#/);
    expect(graphNodeColor("NMR", "dark")).toMatch(/^#/);
  });
});
