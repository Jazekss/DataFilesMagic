import { describe, expect, it } from "vitest";
import { isNewer, pickLatest } from "../lib/community";
import { noticeFor } from "../lib/updater";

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

describe("update offer", () => {
  const rel = (tag: string, extra = {}) => ({
    tag_name: tag,
    assets: [{ name: `App_${tag}_x64-setup.exe`, browser_download_url: `https://x/${tag}.exe`, digest: "sha256:0", size: 1 }],
    ...extra,
  });

  it("goes straight to the highest version, pre-releases included", () => {
    const got = pickLatest([
      rel("v1.0.0-alpha.4"),
      rel("v1.0.0-alpha.10", { prerelease: true }),
      rel("v1.0.0-alpha.9"),
      rel("v2.0.0", { draft: true }),
      { tag_name: "v3.0.0", assets: [] },
    ]);
    expect(got?.version).toBe("1.0.0-alpha.10");
    expect(pickLatest([])).toBeNull();
  });

  it("opens the bubble once per version and tells about a skipped one", () => {
    expect(noticeFor("1.2.0", "", "1.0.0")).toEqual({ show: true, skipped: false });
    expect(noticeFor("1.2.0", "1.2.0", "1.0.0")).toEqual({ show: false, skipped: false });
    expect(noticeFor("1.3.0", "1.2.0", "1.0.0")).toEqual({ show: true, skipped: true });
    expect(noticeFor("1.3.0", "1.2.0", "1.2.0")).toEqual({ show: true, skipped: false });
  });
});
