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
  /** How the owner was determined (rules/install_location/store/etc). */
  owner_source?: string | null;
  confidence: number;
  is_ignored: boolean;
  note: string | null;
  exists: boolean;
  last_verified_at: number;
  /** Scan timestamp when this path was first seen ("new" highlight). */
  first_seen_at?: number | null;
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
  kind: "desktop" | "store" | string;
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
  | "appdata"
  | "largefiles"
  | "unknown"
  | "groups"
  | "cleanup"
  | "settings";
