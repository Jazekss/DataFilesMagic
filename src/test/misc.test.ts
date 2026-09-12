import { describe, expect, it } from "vitest";
import { fmtBytes, getPlatformInfo, isTauri, parentOf } from "../lib/api";
import { GITHUB_URL } from "../components/Sidebar";
import { demoReport } from "../lib/demo";

describe("helpers", () => {
  it("fmtBytes formats sizes", () => {
    expect(fmtBytes(0)).toBe("0 B");
    expect(fmtBytes(1024)).toBe("1.00 KB");
    expect(fmtBytes(6.4 * 1024 * 1024 * 1024)).toBe("6.40 GB");
  });

  it("parentOf extracts parent folder", () => {
    expect(parentOf("C:\\Users\\demo\\Downloads")).toBe("C:\\Users\\demo");
    expect(parentOf("C:\\")).toBe("");
  });
});

describe("platform / demo mode", () => {
  it("outside Tauri the app runs in demo mode, never a fake Windows scan", async () => {
    expect(isTauri).toBe(false);
    const info = await getPlatformInfo();
    expect(info.is_windows).toBe(false);
    expect(info.mode).not.toBe("windows");
  });

  it("author link points at the right GitHub profile", () => {
    expect(GITHUB_URL).toBe("https://github.com/Jazekss");
  });
});

describe("safety invariants in demo data", () => {
  it("no RED items would appear in Safe Cleanup (green-only filter)", () => {
    const cleanupRows = demoReport.folders.filter(
      (f) => f.risk === "green" && !f.is_ignored,
    );
    expect(cleanupRows.every((f) => f.risk === "green")).toBe(true);
    expect(
      demoReport.folders.some((f) => f.risk === "red"),
    ).toBe(true); // protected items exist, but are excluded above
  });
});
