import { describe, expect, it } from "vitest";
import { applyTheme, resolveTheme } from "../lib/theme";

describe("theme", () => {
  it("applies data attributes for dark/light/accent/density", () => {
    applyTheme({ theme: "dark", accent: "violet", density: "comfortable" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.accent).toBe("violet");
    expect(document.documentElement.dataset.density).toBe("comfortable");

    applyTheme({ theme: "light", accent: "green", density: "compact" });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.accent).toBe("green");
  });

  it("resolveTheme honors explicit modes and defaults to dark for system", () => {
    expect(resolveTheme("dark")).toBe("dark");
    expect(resolveTheme("light")).toBe("light");
    // jsdom has no matchMedia -> falls back to dark
    expect(resolveTheme("system")).toBe("dark");
  });
});
