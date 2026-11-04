import type {
  DashboardData,
  DriveInfo,
  FileEntry,
  FolderEntry,
  InstalledApp,
  ScanReport,
  ScanTarget,
} from "../types";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;
const TS = 1768000000;

export const demoDrives: DriveInfo[] = [
  { name: "C:\\", mount: "C:\\", label: "System", file_system: "NTFS", is_removable: false, total_bytes: 476 * GB, used_bytes: 415 * GB, free_bytes: 61 * GB },
  { name: "D:\\", mount: "D:\\", label: "Data", file_system: "NTFS", is_removable: false, total_bytes: 1965 * GB, used_bytes: 1170 * GB, free_bytes: 795 * GB },
  { name: "X:\\", mount: "X:\\", label: "Projects", file_system: "NTFS", is_removable: false, total_bytes: 931 * GB, used_bytes: 843 * GB, free_bytes: 88 * GB },
];

function folder(
  name: string,
  path: string,
  sizeMb: number,
  files: number,
  folders: number,
  detected_type: string,
  risk: string,
  owner_app: string | null,
  confidence: number,
): FolderEntry {
  const idx = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return {
    path,
    name,
    parent_path: idx > 0 ? path.slice(0, idx) : "",
    size_bytes: Math.round(sizeMb * MB),
    file_count: files,
    folder_count: folders,
    modified_at: TS,
    detected_type,
    risk,
    owner_app,
    owner_source: owner_app ? "rules" : null,
    confidence,
    is_ignored: false,
    note: risk === "red" ? "protected - deep scan skipped" : null,
    exists: true,
    last_verified_at: TS,
  };
}

export const demoFolders: FolderEntry[] = [
  folder("Downloads", "C:\\Users\\demo\\Downloads", 24 * 1024, 812, 34, "downloads", "yellow", null, 85),
  folder("WinSxS", "C:\\Windows\\WinSxS", 9 * 1024 + 110, 0, 0, "protected_system", "red", null, 100),
  folder("zz_tmp_build", "X:\\Apps\\zz_tmp_build", 5 * 1024 + 700, 3201, 140, "unknown", "yellow", null, 20),
  folder("GPUCache", "C:\\Users\\demo\\AppData\\Local\\Discord\\GPUCache", 3400, 1204, 8, "gpu_cache", "green", "Discord", 85),
  folder("webcache", "C:\\Users\\demo\\AppData\\Local\\Epic Games\\EpicGamesLauncher\\Saved\\webcache", 1800, 712, 12, "launcher_cache", "green", "Epic Games Launcher", 90),
  folder("SaveGames", "C:\\Users\\demo\\AppData\\Local\\Starfell\\Saved\\SaveGames", 614, 96, 2, "unreal_saves", "yellow", "Starfell", 90),
  folder("lakeside-1489231", "C:\\Users\\demo\\AppData\\Roaming\\RenPy\\lakeside-1489231", 204, 48, 1, "renpy_saves", "yellow", "lakeside", 90),
  folder("htmlcache", "C:\\Program Files (x86)\\Steam\\htmlcache", 388, 210, 4, "launcher_cache", "green", "Steam", 88),
  folder("Logs", "C:\\Users\\demo\\AppData\\Local\\Starfell\\Saved\\Logs", 30, 1, 0, "unreal_logs", "green", "Starfell", 90),
  folder("Example Game", "C:\\Users\\demo\\AppData\\LocalLow\\Example Studio\\Example Game", 512, 330, 9, "unity_game_data", "yellow", "Example Studio / Example Game", 75),
  folder("Crashpad", "C:\\Users\\demo\\AppData\\Roaming\\Code\\Crashpad", 12, 14, 0, "crash_dumps", "green", "VS Code", 90),
  folder("WindowsApps", "C:\\Program Files\\WindowsApps", 22 * 1024, 0, 0, "protected_system", "red", null, 100),
];

export const demoFiles: FileEntry[] = [
  { path: "D:\\ISO\\windows11-23h2.iso", name: "windows11-23h2.iso", parent_path: "D:\\ISO", size_bytes: 6500 * MB, modified_at: TS, owner_app: null, detected_type: "file", risk: "yellow", exists: true, last_verified_at: TS },
  { path: "C:\\Users\\demo\\Downloads\\gamepack.7z", name: "gamepack.7z", parent_path: "C:\\Users\\demo\\Downloads", size_bytes: 4100 * MB, modified_at: TS, owner_app: null, detected_type: "downloads", risk: "yellow", exists: true, last_verified_at: TS },
  { path: "C:\\Users\\demo\\Videos\\capture-2026-08-02.mkv", name: "capture-2026-08-02.mkv", parent_path: "C:\\Users\\demo\\Videos", size_bytes: 3200 * MB, modified_at: TS, owner_app: null, detected_type: "file", risk: "yellow", exists: true, last_verified_at: TS },
];

export const demoTargets = [
  "C:\\",
  "C:\\Users\\demo",
  "C:\\Users\\demo\\AppData\\Local",
  "C:\\Users\\demo\\AppData\\Roaming",
  "C:\\Users\\demo\\AppData\\LocalLow",
  "C:\\Users\\demo\\Documents",
  "C:\\Users\\demo\\Downloads",
  "C:\\Users\\demo\\Saved Games",
  "C:\\ProgramData",
  "C:\\Program Files",
  "C:\\Program Files (x86)",
];

/** Structured variant of demoTargets, grouped per drive. */
export const demoScanTargets: ScanTarget[] = [
  { path: "C:\\", drive: "C:\\", kind: "drive" },
  { path: "C:\\Users\\demo", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\AppData\\Local", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\AppData\\Roaming", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\AppData\\LocalLow", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\Documents", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\Downloads", drive: "C:\\", kind: "user" },
  { path: "C:\\Users\\demo\\Saved Games", drive: "C:\\", kind: "user" },
  { path: "C:\\ProgramData", drive: "C:\\", kind: "system" },
  { path: "C:\\Program Files", drive: "C:\\", kind: "system" },
  { path: "C:\\Program Files (x86)", drive: "C:\\", kind: "system" },
  { path: "D:\\", drive: "D:\\", kind: "drive" },
  { path: "X:\\", drive: "X:\\", kind: "drive" },
];

export const demoAppDataRoots = [
  "C:\\Users\\demo\\AppData\\Local",
  "C:\\Users\\demo\\AppData\\Roaming",
  "C:\\Users\\demo\\AppData\\LocalLow",
];

export const demoReport: ScanReport = {
  scan_id: "demo-scan",
  started_at: TS,
  finished_at: TS + 60,
  cancelled: false,
  targets: demoTargets,
  folders: demoFolders,
  files: demoFiles,
  dirs_scanned: 1284,
  files_seen: 38902,
  denied_paths: ["C:\\System Volume Information"],
};

export const demoDashboard: DashboardData = (() => {
  const green = demoFolders.filter((f) => f.risk === "green");
  const yellow = demoFolders.filter((f) => f.risk === "yellow");
  const red = demoFolders.filter((f) => f.risk === "red");
  return {
    drives: demoDrives,
    last_scan_at: TS + 60,
    last_scan_id: "demo-scan",
    green_bytes: green.reduce((s, f) => s + f.size_bytes, 0),
    yellow_bytes: yellow.reduce((s, f) => s + f.size_bytes, 0),
    red_bytes: red.reduce((s, f) => s + f.size_bytes, 0),
    green_count: green.length,
    yellow_count: yellow.length,
    red_count: red.length,
    top_folders: [...demoFolders].sort((a, b) => b.size_bytes - a.size_bytes),
    top_files: demoFiles,
    protected_areas: red,
    denied_count: 1,
    total_folders: 1284,
    total_files: 38902,
  };
})();

export const demoApps: InstalledApp[] = [
  {
    name: "Discord",
    publisher: "Discord Inc.",
    version: "1.0.9190",
    install_location: "C:\\Users\\demo\\AppData\\Local\\Discord",
    uninstall_command: "C:\\Users\\demo\\AppData\\Local\\Discord\\Update.exe --uninstall",
    estimated_size_bytes: 512 * MB,
    registry_key: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Discord",
    install_date: "20260110",
    kind: "desktop",
  },
  {
    name: "Steam",
    publisher: "Valve Corporation",
    version: null,
    install_location: "C:\\Program Files (x86)\\Steam",
    uninstall_command: "C:\\Program Files (x86)\\Steam\\uninstall.exe",
    estimated_size_bytes: 900 * MB,
    registry_key: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam",
    install_date: "20251102",
    kind: "desktop",
  },
  {
    name: "Visual Studio Code",
    publisher: "Microsoft Corporation",
    version: "1.103.0",
    install_location: "C:\\Users\\demo\\AppData\\Local\\Programs\\Microsoft VS Code",
    uninstall_command: null,
    estimated_size_bytes: 380 * MB,
    registry_key: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VSCode_is1",
    install_date: "20260420",
    kind: "desktop",
  },
];

export const demoStoreApps: InstalledApp[] = [
  {
    name: "Microsoft.WindowsCalculator",
    publisher: "CN=Microsoft Corporation",
    version: "11.2501.2.0",
    install_location: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsCalculator_11.2501.2.0_x64__8wekyb3d8bbwe",
    uninstall_command: null,
    estimated_size_bytes: null,
    registry_key: null,
    install_date: null,
    kind: "store",
  },
  {
    name: "Microsoft.XboxGamingOverlay",
    publisher: "CN=Microsoft Corporation",
    version: "7.225.4192.0",
    install_location: "C:\\Program Files\\WindowsApps\\Microsoft.XboxGamingOverlay_7.225.4192.0_x64__8wekyb3d8bbwe",
    uninstall_command: null,
    estimated_size_bytes: null,
    registry_key: null,
    install_date: null,
    kind: "store",
  },
];
