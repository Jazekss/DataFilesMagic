import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import { fmtDate } from "../lib/api";
import { entryStatus, leftoverKind, folderColumns } from "../lib/columns";
import { demoFolders } from "../lib/demo";
import type { FolderEntry } from "../types";
import { AppsGames } from "../pages/AppsGames";

const wrap = (node: React.ReactNode) =>
  render(<I18nProvider lang="en">{node}</I18nProvider>);

describe("fmtDate", () => {
  it("uses the system locale format (no hardcoded AM/PM)", () => {
    const ts = 1_757_700_000;
    const expected = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts * 1000));
    expect(fmtDate(ts)).toBe(expected);
  });
});

describe("entry status / leftover classification", () => {
  const mk = (over: Partial<FolderEntry>): FolderEntry => ({
    path: "C:\\Users\\u\\AppData\\Local\\X",
    name: "X",
    parent_path: "C:\\Users\\u\\AppData\\Local",
    size_bytes: 1,
    file_count: 0,
    folder_count: 0,
    modified_at: 0,
    detected_type: "app_data",
    risk: "yellow",
    owner_app: null,
    confidence: 20,
    is_ignored: false,
    note: null,
    exists: true,
    last_verified_at: 0,
    ...over,
  });

  it("owned app data is active - never a leftover", () => {
    const f = mk({ owner_app: "Discord" });
    expect(entryStatus(f)).toBe("active_app_data");
  });

  it("owned game data is active game data", () => {
    expect(entryStatus(mk({ owner_app: "Steam", detected_type: "game_data" }))).toBe(
      "active_game_data",
    );
  });

  it("unowned app data in AppData is a removed-app leftover candidate", () => {
    expect(leftoverKind(mk({}))).toBe("removed_app");
  });

  it("unowned game data is an old-game-data leftover", () => {
    expect(leftoverKind(mk({ detected_type: "game_data" }))).toBe("old_game_data");
  });

  it("green unowned folders are orphan cache", () => {
    expect(leftoverKind(mk({ risk: "green", detected_type: "gpu_cache" }))).toBe(
      "orphan_cache",
    );
  });

  it("red entries are protected regardless of owner", () => {
    expect(entryStatus(mk({ risk: "red" }))).toBe("protected");
  });
});

describe("per-table column defaults", () => {
  const t = (k: string) => k;

  it("hides columns listed in opts.hide by default", () => {
    const cols = folderColumns(t, {
      hide: ["type", "files", "folders", "confidence"],
    });
    for (const id of ["type", "files", "folders", "confidence"]) {
      expect(cols.find((c) => c.id === id)?.defaultVisible).toBe(false);
    }
    expect(cols.find((c) => c.id === "name")?.defaultVisible).not.toBe(false);
    expect(cols.find((c) => c.id === "owner")?.defaultVisible).not.toBe(false);
  });

  it("opts.show makes a hidden column visible", () => {
    const cols = folderColumns(t, { show: ["status"] });
    expect(cols.find((c) => c.id === "status")?.defaultVisible).toBe(true);
  });
});

describe("Apps & Games counts", () => {
  it("leftovers excludes folders owned by installed apps", async () => {
    wrap(<AppsGames />);
    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: /Leftovers/ }),
      ).toBeInTheDocument(),
    );
    // Demo data: every appdata-looking folder has an owner, so the
    // leftovers count must be 0 - owned app data is never a leftover.
    const tab = screen.getByRole("tab", { name: /Leftovers/ });
    expect(tab.textContent).toMatch(/Leftovers\s*0/);
    // And demo folders really do have owners, so 0 is meaningful.
    expect(demoFolders.some((f) => f.owner_app)).toBe(true);
  });
});
