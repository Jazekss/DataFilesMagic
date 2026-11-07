import { invoke } from "./devlog";
import type {
  CleanupReport,
  Leftover,
  OnlineHit,
  PortableFound,
  RelinkItem,
  ColumnPref,
  DashboardData,
  DriveInfo,
  InstalledApp,
  PlatformInfo,
  ScanProgress,
  ScanReport,
  ScanTarget,
} from "../types";
import {
  demoAppDataRoots,
  demoApps,
  demoDashboard,
  demoDrives,
  demoReport,
  demoScanTargets,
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

/** Structured scan targets grouped by drive (Scan page). */
export async function getScanTargets(): Promise<ScanTarget[]> {
  if (isTauri) return invoke("get_scan_targets");
  return demoScanTargets;
}

export async function getAppDataRoots(): Promise<string[]> {
  if (isTauri) return invoke("get_appdata_roots");
  return demoAppDataRoots;
}

export async function startScan(
  targets: string[],
  merge = false,
): Promise<string> {
  if (isTauri) return invoke("start_scan", { targets, merge });
  return Promise.resolve("demo-scan");
}

export async function cancelScan(): Promise<void> {
  if (isTauri) return invoke("cancel_scan");
}

export async function pauseScan(): Promise<void> {
  if (isTauri) return invoke("pause_scan");
}

export async function resumeScan(): Promise<void> {
  if (isTauri) return invoke("resume_scan");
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

export interface FolderChange {
  path: string;
  name: string;
  owner_app: string | null;
  before: number;
  after: number;
  kind: "grew" | "shrank" | "new" | "removed";
}

export interface ScanChanges {
  previous_at: number | null;
  total_before: number;
  total_after: number;
  new_count: number;
  new_bytes: number;
  removed_count: number;
  removed_bytes: number;
  changes: FolderChange[];
}

/** What changed between the previous scan and the last one. */
export async function getScanChanges(): Promise<ScanChanges> {
  if (isTauri) return invoke("scan_changes");
  const GB = 1024 ** 3;
  return {
    previous_at: Math.floor(Date.now() / 1000) - 86400 * 3,
    total_before: 412 * GB,
    total_after: 415.6 * GB,
    new_count: 4,
    new_bytes: 6.1 * GB,
    removed_count: 1,
    removed_bytes: 2.4 * GB,
    changes: [
      { path: "C:\\Users\\me\\AppData\\Local\\Steam\\htmlcache", name: "htmlcache", owner_app: "Steam", before: 0.4 * GB, after: 3.9 * GB, kind: "grew" },
      { path: "C:\\Users\\me\\Downloads\\iso", name: "iso", owner_app: null, before: 0, after: 4.2 * GB, kind: "new" },
      { path: "C:\\Users\\me\\AppData\\Local\\Temp", name: "Temp", owner_app: null, before: 3.1 * GB, after: 0.6 * GB, kind: "shrank" },
      { path: "C:\\Games\\OldGame", name: "OldGame", owner_app: "OldGame", before: 2.4 * GB, after: 0, kind: "removed" },
    ],
  };
}

export interface IconRequest {
  id: string;
  registry_key: string | null;
  install_location: string | null;
  name: string | null;
}

/** Program icons as PNG data URLs, keyed by request id (missing = no icon). */
export async function getAppIcons(items: IconRequest[]): Promise<Record<string, string>> {
  if (!isTauri || items.length === 0) return {};
  return invoke("app_icons", { items });
}

export async function listInstalledApps(): Promise<InstalledApp[]> {
  if (isTauri) return invoke("list_installed_apps");
  return demoApps;
}

export async function listStoreApps(): Promise<InstalledApp[]> {
  if (isTauri) return invoke("list_store_apps");
  return demoStoreApps;
}

/** Games known to Steam/Epic launchers (name + install dir). */
export async function listLauncherGames(): Promise<InstalledApp[]> {
  if (isTauri) return invoke("list_launcher_games");
  return [];
}

export async function openPath(path: string): Promise<void> {
  if (isTauri) return invoke("open_path", { path });
}

export interface DirChild {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
  file_count: number;
  folder_count: number;
  modified_at: number;
  /** Private-folder mode when the user marked it (File Manager listing only). */
  private?: string;
  /** Junction/symlink, e.g. a folder moved to another drive. */
  is_link?: boolean;
}

/**
 * TreeSize-style on-demand browse: direct children of a folder with
 * recursive sizes, measured by the backend on a worker thread. Private
 * folders are refused by the backend itself.
 */
export async function listDirChildren(path: string): Promise<DirChild[]> {
  if (isTauri) return invoke("list_dir_children", { path });
  return [];
}

/** Instant listing: folder names without measured sizes (size 0). */
/** Instant listing. `all` also returns private folders and links (marked). */
export async function listDirQuick(path: string, all = false): Promise<DirChild[]> {
  if (isTauri) return invoke("list_dir_quick", { path, all });
  return [];
}

/** Recursive size of one folder (private sub-folders skipped). */
export async function measureFolder(path: string): Promise<DirChild> {
  return invoke("measure_folder", { path });
}

/**
 * Navigates to the Directory Tree page with `path` as the root. The path
 * is stashed on `window` first so it survives the page mount.
 */
export function openInDirTree(path: string) {
  (window as unknown as { __dfm_dirtree_root?: string }).__dfm_dirtree_root =
    path;
  window.dispatchEvent(new CustomEvent("dfm:dtree", { detail: path }));
  window.dispatchEvent(new CustomEvent("dfm:navigate", { detail: "dirtree" }));
}

/** Opens the File Manager page at `path` (a folder, or a file to select). */
export function openInFileManager(path: string) {
  (window as unknown as { __dfm_files_path?: string }).__dfm_files_path = path;
  window.dispatchEvent(new CustomEvent("dfm:files", { detail: path }));
  window.dispatchEvent(new CustomEvent("dfm:navigate", { detail: "files" }));
}

/** Explorer-style icons (PNG data URLs) for a folder listing, keyed by path. */
export async function getFileIcons(
  items: { path: string; is_dir: boolean }[],
): Promise<Record<string, string>> {
  if (!isTauri || items.length === 0) return {};
  return invoke("file_icons", { items });
}

/** Creates an empty folder; returns its path. Errors: bad_name, exists, protected, parent_missing. */
export async function createFolder(parent: string, name: string): Promise<string> {
  return invoke("create_folder", { parent, name });
}

/** Shows the item selected in an Explorer window (never opens the file). */
export async function revealInExplorer(path: string): Promise<void> {
  if (isTauri) return invoke("reveal_in_explorer", { path });
}

/** Interactive console user's profile (not the elevated admin one). */
export async function getPrimaryProfile(): Promise<string> {
  if (!isTauri) return "";
  return invoke("get_primary_profile");
}

/** Runs the app's recorded uninstall command (detached). */
/** Safe Cleanup: empties GREEN folders (contents to the Recycle Bin). */
export async function emptyGreenFolders(paths: string[]): Promise<CleanupReport> {
  if (!isTauri)
    return { deleted: paths, kept: [], keep_folder: null, reg_backup: null, errors: [], freed_bytes: 0 };
  return invoke("empty_green_folders", { paths });
}

/** Runs the vendor uninstaller (silent + elevated when possible).
 *  Resolves to true when the unattended form was used. */
export async function uninstallApp(
  uninstallCommand: string,
  registryKey?: string | null,
  silent = true,
): Promise<boolean> {
  if (!isTauri) return silent;
  return invoke("uninstall_app", { uninstallCommand, registryKey: registryKey ?? null, silent });
}

/** Moves a folder to destRoot and leaves a junction at the old path. */
export interface MovePlan {
  source: string;
  dest: string;
  target_root: string;
  size_bytes: number;
  file_count: number;
  in_use: boolean;
  processes: string[];
  has_links: boolean;
  dest_exists: boolean;
  same_drive: boolean;
  dest_free_bytes: number;
}

export interface MovedItem {
  original: string;
  target: string;
  size_bytes: number;
  file_count: number;
  moved_at: number;
  owner: string;
  leftover: string;
  ok: boolean;
}

/** Dry run of a move: destination, size, in-use check, running programs. */
export async function getMovePlan(
  path: string,
  installLocation?: string | null,
): Promise<MovePlan> {
  if (!isTauri) throw new Error("demo mode");
  return invoke("get_move_plan", { path, installLocation: installLocation ?? null });
}

/**
 * Moves a folder to the configured target drive (mirrored structure) and
 * leaves a junction at the original path.
 */
export async function moveFolderLink(
  path: string,
  owner?: string | null,
): Promise<MovedItem> {
  if (!isTauri) throw new Error("demo mode");
  return invoke("move_folder_link", { path, owner: owner ?? null });
}

export async function listMovedItems(): Promise<MovedItem[]> {
  if (!isTauri) return [];
  return invoke("list_moved_items");
}

export async function restoreMovedItem(original: string): Promise<void> {
  if (!isTauri) return;
  return invoke("restore_moved_item", { original });
}

export async function forgetMovedItem(original: string): Promise<void> {
  if (!isTauri) return;
  return invoke("forget_moved_item", { original });
}

export interface ExeIdentity {
  product_name: string;
  publisher: string;
  folder: string;
}

/** Reads ProductName/CompanyName of a user-picked .exe. */
export async function identifyExe(path: string): Promise<ExeIdentity> {
  if (!isTauri) {
    const name = path.split(/[\\/]/).pop()?.replace(/\.exe$/i, "") ?? path;
    return { product_name: name, publisher: "", folder: "" };
  }
  return invoke("identify_exe", { path });
}

export interface CommunityInfo {
  builtin_count: number;
  downloaded_count: number;
  downloaded_at: number;
  downloaded_version: string;
  /** Publishers downloaded from GitHub. */
  publishers_count?: number;
}

export async function communityRulesInfo(): Promise<CommunityInfo | null> {
  if (!isTauri) return null;
  return invoke("community_rules_info");
}

export async function setCommunityPublishers(text: string): Promise<number> {
  if (!isTauri) return 0;
  return invoke("set_community_publishers", { text });
}

export async function communityPublishers(): Promise<[string, string[]][]> {
  if (!isTauri) return [];
  return invoke("community_publishers");
}

/** Writes a downloaded language pack; false = kept the user's own file. */
export async function saveCommunityLanguage(id: string, json: string): Promise<boolean> {
  if (!isTauri) return false;
  return invoke("save_community_language", { id, json });
}

export async function setCommunityRules(json: string): Promise<number> {
  if (!isTauri) return 0;
  return invoke("set_community_rules", { json });
}

/** Uninstall-registry entries whose targets are gone (leftovers). */
export async function getRegistryOrphans(): Promise<InstalledApp[]> {
  if (!isTauri) return [];
  return invoke("list_registry_orphans");
}

/** Discovered folders/registry keys belonging to an installed app. */
export async function getAppRelations(
  app: import("../types").InstalledApp,
): Promise<import("../types").AppRelation[]> {
  if (!isTauri) return [];
  return invoke("get_app_relations", { app });
}

/** Recursive size tree for the nested WizTree-style treemap. */
export interface TreeNode {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
  children: TreeNode[];
}

/**
 * One read-only walk returns the whole size tree of `path` (depth/node
 * capped backend-side). The treemap drills into this without refetching.
 */
export async function dirTree(path: string): Promise<TreeNode | null> {
  if (isTauri) return invoke("dir_tree", { path });
  return null;
}

/** Opens (or focuses) the separate resizable Treemap window. */
export async function openTreemapWindow(): Promise<void> {
  if (isTauri) return invoke("open_treemap_window");
}

/** Closes the pop-out Treemap window (inline panel reappears). */
export async function closeTreemapWindow(): Promise<void> {
  if (isTauri) return invoke("close_treemap_window");
}

/** Whether the pop-out Treemap window currently exists. */
export async function treemapWindowExists(): Promise<boolean> {
  if (isTauri) return invoke("treemap_window_exists");
  return false;
}

export interface CustomLang {
  id: string;
  label: string;
}

/** Community language packs from `<app_data>/langs/*.json`. */
export async function listCustomLanguages(): Promise<CustomLang[]> {
  if (isTauri) return invoke("list_custom_languages");
  return [];
}

export async function loadCustomLanguage(
  id: string,
): Promise<Record<string, string> | null> {
  if (isTauri) return invoke("load_custom_language", { id });
  return null;
}

/** Creates+opens the langs folder and drops an English template there. */
export async function openLangsFolder(): Promise<void> {
  if (isTauri) return invoke("open_langs_folder");
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri) return invoke("open_external", { url });
  window.open(url, "_blank", "noopener");
}

let webInApp = true;
export function setWebSearchInApp(on: boolean) {
  webInApp = on;
}
/**
 * Manual web search: a small in-app window (no address bar, gone after a
 * restart) or the default browser, depending on the setting.
 */
export async function webSearch(url: string, title?: string): Promise<void> {
  if (isTauri && webInApp) return invoke("open_web_search", { url, title: title ?? null });
  return openExternal(url);
}

/** Administrator mode (title bar shield). */
export async function isAdmin(): Promise<boolean> {
  return isTauri ? invoke("is_admin") : false;
}
export async function restartAsAdmin(): Promise<void> {
  if (isTauri) return invoke("restart_as_admin");
}
/** Opens Registry Editor at `key` ("HKLM\SOFTWARE\..."). */
export async function openRegistryKey(key: string): Promise<void> {
  if (isTauri) return invoke("open_registry_key", { key });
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

export interface CustomAppInput {
  path: string;
  name?: string;
  type: "program" | "game" | "portable";
  publisher?: string;
  note?: string;
  /** Optional known AppData data folder belonging to this app. */
  appdata_path?: string;
  /** Optional known Documents data folder belonging to this app. */
  documents_path?: string;
}

/**
 * Registers a user-added app/game/portable root in the `customApps`
 * setting. Future scans treat its install location as the owner of
 * matching data folders.
 */
export async function registerCustomApp(app: CustomAppInput): Promise<void> {
  const raw = await getSetting("customApps");
  const list = raw ? (JSON.parse(raw) as CustomAppInput[]) : [];
  if (!Array.isArray(list)) return;
  const i = list.findIndex(
    (c) => c.path?.toLowerCase() === app.path.toLowerCase(),
  );
  if (i >= 0) list[i] = { ...list[i], ...app };
  else list.push(app);
  await setSetting("customApps", JSON.stringify(list));
}

/**
 * Marks a folder as a portable app/game root: registers it in customApps
 * (so future scans attribute its data folders to it) and sets an owner
 * override so the current report updates immediately.
 */
export async function markPortableApp(path: string, name: string): Promise<void> {
  try {
    await registerCustomApp({ path, name, type: "portable" });
  } finally {
    await setFolderOverride(path, name, "app", "");
  }
}

export interface FolderIdentity {
  path: string;
  product_name: string | null;
  publisher: string | null;
  kind: "game" | "app";
  confidence: number;
  via: string;
  /** Most plausible main exe file name, when the folder holds programs. */
  main_exe: string | null;
  /** Helper executables found next to the main exe. */
  aux_exes: string[];
}

/**
 * Offline identification of portable/unregistered folders - the backend
 * reads exe VERSIONINFO, Steam manifests and package.json/uproject files.
 * Runs in a background worker; no network access.
 */
export async function identifyFolders(paths: string[]): Promise<FolderIdentity[]> {
  if (isTauri) return invoke("identify_folders", { paths });
  return [];
}

/**
 * Registers a folder with its identified metadata (product name,
 * publisher, game/app kind) and overrides the current report row.
 */
export async function markIdentifiedApp(
  f: { path: string; name: string },
  id: FolderIdentity | undefined,
): Promise<void> {
  const name = id?.product_name || f.name;
  const type = id?.kind === "game" ? "game" : "portable";
  try {
    await registerCustomApp({
      path: f.path,
      name,
      publisher: id?.publisher ?? undefined,
      type,
    });
  } finally {
    await setFolderOverride(f.path, name, type === "game" ? "game" : "app", "");
  }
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
 * Single date/time formatter for the whole app. Default is the European
 * 24-hour style `DD/MM/YY HH:mm`; the "12h" setting switches to
 * `DD/MM/YY h:mm AM/PM`. `fmtDateFull` adds a 4-digit year and seconds
 * for hover titles.
 */
let hour12 = false;

/** Called by the settings provider whenever `settings.timeFormat` changes. */
export function setHour12(v: boolean) {
  hour12 = v;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function fmtTime(d: Date, withSeconds: boolean): string {
  const sec = withSeconds ? `:${pad2(d.getSeconds())}` : "";
  if (hour12) {
    const h24 = d.getHours();
    const h = h24 % 12 || 12;
    return `${h}:${pad2(d.getMinutes())}${sec} ${h24 < 12 ? "AM" : "PM"}`;
  }
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}${sec}`;
}

export function fmtDate(unixSecs: number | null | undefined): string {
  if (!unixSecs) return "-";
  const d = new Date(unixSecs * 1000);
  const yy = String(d.getFullYear()).slice(-2);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${yy} ${fmtTime(d, false)}`;
}

export function fmtDateFull(unixSecs: number | null | undefined): string {
  if (!unixSecs) return "-";
  const d = new Date(unixSecs * 1000);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${fmtTime(d, true)}`;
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

/** Built-in publisher database: [name, aliases][]. */
export async function listBuiltinPublishers(): Promise<[string, string[]][]> {
  if (!isTauri) return [];
  return invoke("list_builtin_publishers");
}

// ---------------------------------------------------------------- uninstall

/** Still installed? (registry entry present / install dir exists). */
export async function isAppInstalled(app: InstalledApp): Promise<boolean> {
  if (!isTauri) return false;
  return invoke("is_app_installed", { app });
}

/** Folders + registry keys the app left behind. */
export async function getLeftovers(app: InstalledApp): Promise<Leftover[]> {
  if (!isTauri) {
    return [
      { path: String.raw`C:\Users\demo\AppData\Roaming\ ` .trim() + app.name, kind: "folder", zone: "appdata", source: "name_match", size_bytes: 12_000_000, file_count: 40, strong: true, saves: false, is_link: false, link_target: null },
      { path: String.raw`C:\Users\demo\Saved Games\ `.trim() + app.name, kind: "folder", zone: "savedgames", source: "name_match", size_bytes: 3_000_000, file_count: 12, strong: true, saves: true, is_link: false, link_target: null },
      { path: String.raw`HKCU\SOFTWARE\Demo\ `.trim() + app.name, kind: "registry", zone: "registry", source: "name_match", size_bytes: 0, file_count: 0, strong: true, saves: false, is_link: false, link_target: null },
    ];
  }
  return invoke("get_leftovers", { app });
}

/** Deletes `del` (Recycle Bin / .reg backup) and moves `keep` to keepRoot. */
export async function cleanupLeftovers(
  app: InstalledApp,
  del: Leftover[],
  keep: Leftover[],
  keepRoot: string | null,
): Promise<CleanupReport> {
  if (!isTauri) {
    return { deleted: del.map((d) => d.path), kept: keep.map((k) => k.path), keep_folder: keepRoot, reg_backup: null, errors: [] };
  }
  return invoke("cleanup_leftovers", { app, delete: del, keep, keepRoot });
}

// ---------------------------------------------------------------- relink

export async function scanRelink(root?: string): Promise<RelinkItem[]> {
  if (!isTauri) return [];
  return invoke("scan_relink", { root: root ?? null });
}

export async function relinkItems(
  items: RelinkItem[],
  replaceExisting: boolean,
): Promise<{ original: string; ok: boolean; message: string }[]> {
  if (!isTauri) return [];
  return invoke("relink_items", { items, replaceExisting });
}

// ---------------------------------------------------------------- portables

export async function discoverPortables(): Promise<PortableFound[]> {
  if (!isTauri) return [];
  return invoke("discover_portables");
}

export async function onlineIdentify(names: string[]): Promise<OnlineHit[]> {
  if (!isTauri || names.length === 0) return [];
  return invoke("online_identify", { names });
}

/** Test log state: on/off and the current file path. */
export interface DevLogInfo {
  enabled: boolean;
  file: string | null;
  dir: string | null;
}
export async function devLogInfo(): Promise<DevLogInfo> {
  if (!isTauri) return { enabled: false, file: null, dir: null };
  return invoke("dev_log_info");
}
export async function setDevLog(enabled: boolean): Promise<void> {
  if (isTauri) return invoke("set_dev_log", { enabled });
}
export async function openLogFolder(): Promise<void> {
  if (isTauri) return invoke("open_log_folder");
}

/** Measured sizes of folders (cached 7 days in the backend). */
export async function folderSizes(paths: string[]): Promise<Record<string, number>> {
  if (!isTauri || paths.length === 0) return {};
  return invoke("folder_sizes", { paths });
}

/**
 * Folders that an installer put there (Program Files, ProgramData, Windows):
 * never "portable", even when no uninstall entry points at them.
 */
export function isInstallerArea(path: string): boolean {
  return /^[a-z]:\\(program files( \(x86\))?|programdata|windows)(\\|$)/i.test(path);
}
