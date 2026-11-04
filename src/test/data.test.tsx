import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import { fmtDate, fmtDateFull, isStructuralFolder, setHour12 } from "../lib/api";
import { entryStatus, leftoverKind, folderColumns } from "../lib/columns";
import { demoFolders } from "../lib/demo";
import { DataTable } from "../components/DataTable";
import type { FolderEntry } from "../types";
import { AppsGames } from "../pages/AppsGames";

const wrap = (node: React.ReactNode) =>
  render(<I18nProvider lang="en">{node}</I18nProvider>);

describe("fmtDate", () => {
  it("formats DD/MM/YY HH:mm in 24h mode and h:mm AM/PM in 12h mode", () => {
    const ts = 1_757_700_000; // fixed timestamp
    const d = new Date(ts * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`;

    setHour12(false);
    expect(fmtDate(ts)).toBe(`${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`);
    expect(fmtDateFull(ts)).toContain(`:${pad(d.getSeconds())}`);

    setHour12(true);
    const h24 = d.getHours();
    const h = h24 % 12 || 12;
    expect(fmtDate(ts)).toBe(
      `${date} ${h}:${pad(d.getMinutes())} ${h24 < 12 ? "AM" : "PM"}`,
    );
    setHour12(false);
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

  it("Games tab shows installations only - AppData game data stays in AppData", async () => {
    wrap(<AppsGames />);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Games/ })).toBeInTheDocument(),
    );
    // All demo game data lives under AppData -> the Games tab must be 0.
    const games = screen.getByRole("tab", { name: /Games/ });
    expect(games.textContent).toMatch(/Games\s*0/);
  });
});

describe("structural folders", () => {
  it("flags drive roots, appdata roots and well-known containers", () => {
    expect(isStructuralFolder("C:\\")).toBe(true);
    expect(isStructuralFolder("C:\\Users\\color")).toBe(true);
    expect(isStructuralFolder("C:\\Users\\color\\AppData")).toBe(true);
    expect(isStructuralFolder("C:\\Users\\color\\AppData\\Local")).toBe(true);
    expect(isStructuralFolder("C:\\Program Files")).toBe(true);
    expect(isStructuralFolder("C:\\ProgramData")).toBe(true);
    expect(isStructuralFolder("C:\\Users\\color\\Downloads")).toBe(true);
    // Targets themselves are structural.
    expect(isStructuralFolder("X:\\Apps", ["X:\\Apps"])).toBe(true);
  });

  it("does not flag real app folders", () => {
    expect(
      isStructuralFolder("C:\\Users\\u\\AppData\\Local\\Discord"),
    ).toBe(false);
    expect(isStructuralFolder("C:\\Program Files\\Steam")).toBe(false);
    expect(isStructuralFolder("X:\\Games\\Starfield")).toBe(false);
  });
});

describe("table sorting", () => {
  const t = (k: string) => k;
  const rows: FolderEntry[] = [
    {
      path: "C:\\B", name: "B", parent_path: "C:\\", size_bytes: 10,
      file_count: 0, folder_count: 0, modified_at: 100, detected_type: "x",
      risk: "green", owner_app: null, confidence: 0, is_ignored: false,
      note: null, exists: true, last_verified_at: 0,
    },
    {
      path: "C:\\A", name: "A", parent_path: "C:\\", size_bytes: 5,
      file_count: 0, folder_count: 0, modified_at: 200, detected_type: "x",
      risk: "green", owner_app: null, confidence: 0, is_ignored: false,
      note: null, exists: true, last_verified_at: 0,
    },
  ];

  const firstCells = () =>
    [...document.querySelectorAll("tbody tr td:first-child")].map(
      (td) => td.textContent,
    );

  it("sorts by name, then size numerically, then restores default", async () => {
    wrap(
      <DataTable
        tableId="test_sort"
        columns={folderColumns(t)}
        rows={rows}
        rowKey={(r) => r.path}
      />,
    );
    await waitFor(() => expect(firstCells()).toEqual(["B", "A"]));
    fireEvent.click(screen.getByText("table.name"));
    expect(firstCells()).toEqual(["A", "B"]);
    // Size: 10 > 5 - ascending puts A (5) first.
    fireEvent.click(screen.getByText("table.size"));
    expect(firstCells()).toEqual(["A", "B"]);
    fireEvent.click(screen.getByText("table.size"));
    expect(firstCells()).toEqual(["B", "A"]);
    // Third click restores default order.
    fireEvent.click(screen.getByText("table.size"));
    expect(firstCells()).toEqual(["B", "A"]);
  });

  it("sorts modified by timestamp not text", async () => {
    wrap(
      <DataTable
        tableId="test_sort_date"
        columns={folderColumns(t)}
        rows={rows}
        rowKey={(r) => r.path}
      />,
    );
    await waitFor(() => expect(firstCells()).toEqual(["B", "A"]));
    // Ascending modified: B (100) before A (200).
    fireEvent.click(screen.getByText("table.modified"));
    expect(firstCells()).toEqual(["B", "A"]);
  });
});
