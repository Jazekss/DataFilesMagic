import { describe, expect, it } from "vitest";
import { isNewer } from "../lib/community";

describe("isNewer", () => {
  it("compares versions numerically", () => {
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("v0.3.0", "0.2.0")).toBe(true);
    expect(isNewer("0.2.0", "0.2.0")).toBe(false);
    expect(isNewer("0.2", "0.2.1")).toBe(false);
    expect(isNewer("1.0.0", "0.99.0")).toBe(true);
  });

  it("orders pre-releases", () => {
    expect(isNewer("1.0.0", "1.0.0-alpha")).toBe(true);
    expect(isNewer("1.0.0-alpha", "1.0.0")).toBe(false);
    expect(isNewer("v1.0.0-alpha.2", "1.0.0-alpha")).toBe(true);
    expect(isNewer("1.0.0-alpha.2", "1.0.0-alpha.10")).toBe(false);
    expect(isNewer("1.0.0-beta", "1.0.0-alpha.3")).toBe(true);
    expect(isNewer("1.0.0-rc.1", "1.0.0-beta")).toBe(true);
    expect(isNewer("1.0.0-alpha", "1.0.0-alpha")).toBe(false);
    expect(isNewer("1.0.1-alpha", "1.0.0")).toBe(true);
  });
});
