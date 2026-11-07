export interface DriveInfo {
  name: string;
  mount: string;
  label: string;
  file_system: string;
  is_removable: boolean;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
}

export interface FolderEntry {
  path: string;
  name: string;
  parent_path: string;
  size_bytes: number;
  file_count: number;
  folder_count: number;
  modified_at: number;
  detected_type: string;
  risk: "green" | "yellow" | "red" | string;
  owner_app: string | null;
  /** Canonical vendor for grouping (NVIDIA for all NVIDIA products). */
  owner_vendor?: string | null;
  /** How the owner was determined (rules/install_location/store/etc). */
  owner_source?: string | null;
  confidence: number;
  is_ignored: boolean;
  note: string | null;
  exists: boolean;
  last_verified_at: number;
  /** Scan timestamp when this path was first seen ("new" highlight). */
  first_seen_at?: number | null;
  /** Filesystem creation time (unix secs; 0 when unknown). */
  created_at?: number;
  /** The entry itself is a junction/symlink (moved elsewhere). */
  is_link?: boolean;
  /** Generic folder whose children are listed as individual entries. */
  is_container?: boolean;
  /** Appeared since the previous scan of the same area. */
  is_new?: boolean;
  /** Windows "hidden" attribute. */
  is_hidden?: boolean;
}

export interface FileEntry {
  path: string;
  name: string;
  parent_path: string;
  size_bytes: number;
  modified_at: number;
  /** Owner/type/risk inherited from the parent directory. */
  owner_app?: string | null;
  detected_type?: string;
  risk?: string;
  exists: boolean;
  last_verified_at: number;
  /** Windows "hidden" attribute. */
  is_hidden?: boolean;
}

export interface ScanReport {
  scan_id: string;
  started_at: number;
  finished_at: number;
  cancelled: boolean;
  targets: string[];
  folders: FolderEntry[];
  files: FileEntry[];
  /** Totals seen during the scan (lists may be truncated). */
  dirs_scanned?: number;
  files_seen?: number;
  denied_paths: string[];
}

export interface ScanProgress {
  scan_id: string;
  current_path: string;
  dirs_scanned: number;
  files_seen: number;
  entries_found: number;
  done: boolean;
  cancelled: boolean;
  /** True while the scan is paused by the user. */
  paused?: boolean;
}

/** One selectable scan target; grouped by `drive` in the Scan page. */
export interface ScanTarget {
  path: string;
  /** Drive root this target belongs to, e.g. "C:\\". */
  drive: string;
  /** "drive" (whole drive root) | "system" | "user" */
  kind: string;
}

/** A folder or registry key discovered as belonging to an app. */
export interface AppRelation {
  path: string;
  /** "install" | "appdata" | "programdata" | "documents" |
      "savedgames" | "profile" | "registry" | "uninstall_log" */
  kind: string;
  /** "install_location" | "name_match" | "publisher" | "inno_log" | "reg_key" */
  source: string;
  exists: boolean;
}

export interface InstalledApp {
  name: string;
  publisher: string | null;
  version: string | null;
  install_location: string | null;
  uninstall_command: string | null;
  estimated_size_bytes: number | null;
  registry_key: string | null;
  install_date: string | null;
  kind: "desktop" | "store" | "registry_orphan" | string;
  /** Why an entry is an orphan, or where a moved copy was found. */
  note?: string;
  /** Classified as a game (launcher, publisher, path or engine files). */
  is_game?: boolean;
  /** Installed since the previous scan. */
  is_new?: boolean;
  first_seen_at?: number | null;
}

/** Something an uninstaller left behind. */
export interface Leftover {
  path: string;
  kind: "folder" | "registry";
  zone: string;
  source: string;
  size_bytes: number;
  file_count: number;
  strong: boolean;
  saves: boolean;
  is_link: boolean;
  link_target: string | null;
}

export interface CleanupReport {
  deleted: string[];
  kept: string[];
  keep_folder: string | null;
  reg_backup: string | null;
  errors: string[];
  elevated?: boolean;
  freed_bytes?: number;
  skipped_bytes?: number;
  /** Safe Cleanup: what is left per folder: [path, files, bytes]. */
  remaining?: [string, number, number][];
}

export interface RelinkItem {
  original: string;
  target: string;
  owner: string;
  size_bytes: number;
  file_count: number;
  moved_at: number;
  status: "linked" | "ready" | "exists" | "other_link" | "target_missing";
}

export interface PortableFound {
  path: string;
  folder: string;
  name: string;
  publisher: string | null;
  is_game: boolean;
  size_bytes: number;
  main_exe: string | null;
  via: string;
  confidence: number;
}

export interface OnlineHit {
  query: string;
  title: string;
  kind: "game" | "app" | "unknown";
  source: "steam" | "wikipedia" | "none";
  url: string | null;
  confidence: number;
}

export interface ColumnPref {
  table_id: string;
  column_id: string;
  width: number | null;
  visible: boolean;
  order_index: number;
}

export interface PlatformInfo {
  mode: string;
  is_windows: boolean;
  app_version: string;
}

export interface DashboardData {
  drives: DriveInfo[];
  last_scan_at: number | null;
  last_scan_id: string | null;
  green_bytes: number;
  yellow_bytes: number;
  red_bytes: number;
  green_count: number;
  yellow_count: number;
  red_count: number;
  top_folders: FolderEntry[];
  top_files: FileEntry[];
  protected_areas: FolderEntry[];
  denied_count: number;
  total_folders?: number;
  total_files?: number;
}

export type PageId =
  | "dashboard"
  | "scan"
  | "apps"
  | "uninstall"
  | "appdata"
  | "largefiles"
  | "dirtree"
  | "files"
  | "unknown"
  | "cleanup"
  | "settings";
