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
});
