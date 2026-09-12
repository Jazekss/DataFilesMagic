import { invoke } from "@tauri-apps/api/core";
import type {
  ColumnPref,
  DashboardData,
  DriveInfo,
  InstalledApp,
  PlatformInfo,
  ScanProgress,
  ScanReport,
} from "../types";
import {
  demoAppDataRoots,
  demoApps,
  demoDashboard,
  demoDrives,
  demoReport,
  demoStoreApps,
  demoTargets,
} from "./demo";

/** True when running inside the Tauri webview. False in browser/vitest. */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const LS_PREFIX = "dfm.";

function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(LS_PREFIX + key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string) {
  try {
    window.localStorage.setItem(LS_PREFIX + key, value);
  } catch {
    /* ignore */
  }
}

export async function getPlatformInfo(): Promise<PlatformInfo> {
  if (isTauri) return invoke("get_platform_info");
  return { mode: "demo", is_windows: false, app_version: "0.1.0" };
}

export async function getDrives(): Promise<DriveInfo[]> {
  if (isTauri) return invoke("get_drives");
  return demoDrives;
}

export async function getDefaultTargets(): Promise<string[]> {
  if (isTauri) return invoke("get_default_targets");
  return demoTargets;
}

export async function getAppDataRoots(): Promise<string[]> {
  if (isTauri) return invoke("get_appdata_roots");
  return demoAppDataRoots;
}

export async function startScan(targets: string[]): Promise<string> {
  if (isTauri) return invoke("start_scan", { targets });
  return Promise.resolve("demo-scan");
}

export async function cancelScan(): Promise<void> {
  if (isTauri) return invoke("cancel_scan");
}

export async function getScanStatus(): Promise<ScanProgress | null> {
  if (isTauri) return invoke("get_scan_status");
  return null;
}

export async function getLastReport(): Promise<ScanReport | null> {
  if (isTauri) return invoke("get_last_report");
  return demoReport;
}

export async function getDashboard(): Promise<DashboardData> {
  if (isTauri) return invoke("get_dashboard");
  return demoDashboard;
}

export async function listInstalledApps(): Promise<InstalledApp[]> {
  if (isTauri) return invoke("list_installed_apps");
  return demoApps;
}

export async function listStoreApps(): Promise<InstalledApp[]> {
  if (isTauri) return invoke("list_store_apps");
  return demoStoreApps;
}

export async function openPath(path: string): Promise<void> {
  if (isTauri) return invoke("open_path", { path });
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri) return invoke("open_external", { url });
  window.open(url, "_blank", "noopener");
}

export async function exportReport(
  format: "txt" | "json",
  path: string,
): Promise<void> {
  if (isTauri) return invoke("export_report", { format, path });
}

// ---------- settings (SQLite via backend, localStorage in demo) ----------

export async function getSetting(key: string): Promise<string | null> {
  if (isTauri) return invoke("get_setting", { key });
  return lsGet("setting." + key);
}

export async function setSetting(key: string, value: string): Promise<void> {
  if (isTauri) return invoke("set_setting", { key, value });
  lsSet("setting." + key, value);
}

// ---------- table column prefs ----------

export async function getColumnPrefs(tableId: string): Promise<ColumnPref[]> {
  if (isTauri) return invoke("get_column_prefs", { tableId });
  const raw = lsGet("cols." + tableId);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as ColumnPref[];
  } catch {
    return [];
  }
}

export async function setColumnPref(pref: ColumnPref): Promise<void> {
  if (isTauri) {
    return invoke("set_column_pref", {
      tableId: pref.table_id,
      columnId: pref.column_id,
      width: pref.width,
      visible: pref.visible,
      orderIndex: pref.order_index,
    });
  }
  const all = await getColumnPrefs(pref.table_id);
  const idx = all.findIndex((p) => p.column_id === pref.column_id);
  if (idx >= 0) all[idx] = pref;
  else all.push(pref);
  lsSet("cols." + pref.table_id, JSON.stringify(all));
}

export async function resetColumnPrefs(tableId?: string): Promise<void> {
  if (isTauri) return invoke("reset_column_prefs", { tableId: tableId ?? null });
  if (tableId) {
    window.localStorage.removeItem(LS_PREFIX + "cols." + tableId);
  } else {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LS_PREFIX + "cols.")) keys.push(k);
    }
    keys.forEach((k) => window.localStorage.removeItem(k));
  }
}

export async function setIgnored(path: string, ignored: boolean): Promise<void> {
  if (isTauri) return invoke("set_ignored", { path, ignored });
}

export async function setUserLabel(path: string, label: string): Promise<void> {
  if (isTauri) return invoke("set_user_label", { path, label });
}

export async function setFolderOverride(
  path: string,
  owner: string,
  category: string,
  note: string,
): Promise<void> {
  if (isTauri) {
    return invoke("set_folder_override", { path, owner, category, note });
  }
  lsSet("override." + path.toLowerCase(), JSON.stringify({ owner, category, note }));
}

export async function removeFolderOverride(path: string): Promise<void> {
  if (isTauri) return invoke("remove_folder_override", { path });
  window.localStorage.removeItem(LS_PREFIX + "override." + path.toLowerCase());
}

// ---------- helpers ----------

export function fmtBytes(b: number): string {
  if (!Number.isFinite(b) || b <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = b;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : v >= 100 ? 0 : 2)} ${units[i]}`;
}

/**
 * Single date/time formatter for the whole app. Uses the system locale
 * without forcing `hour12`, so Windows 24h users get "12.09.2026 17:36"
 * and 12h users get "9/12/2026, 5:36 PM" automatically.
 */
const dateFmt = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function fmtDate(unixSecs: number | null | undefined): string {
  if (!unixSecs) return "-";
  return dateFmt.format(new Date(unixSecs * 1000));
}

export function parentOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return idx > 0 ? trimmed.slice(0, idx) : "";
}

/** Well-known container folder basenames (case-insensitive). */
const STRUCTURAL_BASES = new Set([
  "appdata",
  "local",
  "roaming",
  "locallow",
  "program files",
  "program files (x86)",
  "programdata",
  "documents",
  "my documents",
  "downloads",
  "saved games",
  "windows",
  "users",
]);

/**
 * Structural/container folders: scan roots, drive roots, user profile,
 * AppData trees, Program Files etc. They are aggregators - never shown
 * as a "largest app folder" or a leftover, only as scopes/groups.
 */
export function isStructuralFolder(path: string, targets: string[] = []): boolean {
  const p = path.replace(/[\\/]+$/, "").toLowerCase();
  if (/^[a-z]:$/.test(p)) return true; // drive root like "c:"
  if (/^[a-z]:\\users\\[^\\]+$/.test(p)) return true; // user profile
  if (
    targets.some((t) => t.replace(/[\\/]+$/, "").toLowerCase() === p)
  )
    return true; // scan root itself
  const base = p.split("\\").pop() ?? p;
  if (!STRUCTURAL_BASES.has(base)) return false;
  // "local"/"roaming"/"locallow" only count as containers under appdata.
  if (["local", "roaming", "locallow"].includes(base)) {
    return p.includes("\\appdata\\");
  }
  return true;
}
