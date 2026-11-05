use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriveInfo {
    /// Display name, e.g. "C:\".
    pub name: String,
    pub mount: String,
    /// Volume label, when the OS provides one.
    pub label: String,
    pub file_system: String,
    pub is_removable: bool,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderEntry {
    pub path: String,
    pub name: String,
    pub parent_path: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub modified_at: i64,
    pub detected_type: String,
    pub risk: String,
    pub owner_app: Option<String>,
    /// Canonical vendor for grouping (e.g. "NVIDIA" for NVIDIA App /
    /// FrameView / Corporation folders). From the publisher database.
    #[serde(default)]
    pub owner_vendor: Option<String>,
    /// How the owner was determined: rules | install_location | registry_name
    /// | publisher | store | steam | unity | unreal | electron | portable |
    /// user_label | lookup
    #[serde(default)]
    pub owner_source: Option<String>,
    pub confidence: u8,
    pub is_ignored: bool,
    pub note: Option<String>,
    /// Whether the path still exists (verified on load).
    #[serde(default = "default_true")]
    pub exists: bool,
    #[serde(default)]
    pub last_verified_at: i64,
    /// Scan timestamp when this path was first seen (for "new" highlight).
    #[serde(default)]
    pub first_seen_at: Option<i64>,
    /// Filesystem creation time (unix secs; 0 when unknown).
    #[serde(default)]
    pub created_at: i64,
    /// True when the entry itself is a junction/symlink (folder was
    /// moved to another location - the data lives elsewhere).
    #[serde(default)]
    pub is_link: bool,
    /// Generic folder whose children are listed as individual entries
    /// (publisher containers like `Program Files\Adobe`). Informational
    /// only - excluded from byte totals to avoid double counting.
    #[serde(default)]
    pub is_container: bool,
    /// Appeared since the previous scan of the same area (not set on the
    /// very first scan, which only records a baseline).
    #[serde(default)]
    pub is_new: bool,
    /// Has the Windows "hidden" attribute.
    #[serde(default)]
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub parent_path: String,
    pub size_bytes: u64,
    pub modified_at: i64,
    /// Owner/type/risk inherited from the file's parent directory.
    #[serde(default)]
    pub owner_app: Option<String>,
    #[serde(default)]
    pub detected_type: String,
    #[serde(default)]
    pub risk: String,
    #[serde(default = "default_true")]
    pub exists: bool,
    #[serde(default)]
    pub last_verified_at: i64,
    /// Has the Windows "hidden" attribute.
    #[serde(default)]
    pub is_hidden: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScanReport {
    pub scan_id: String,
    pub started_at: i64,
    pub finished_at: i64,
    pub cancelled: bool,
    pub targets: Vec<String>,
    pub folders: Vec<FolderEntry>,
    pub files: Vec<FileEntry>,
    /// Totals seen during the scan (files/folders may be truncated below).
    #[serde(default)]
    pub dirs_scanned: u64,
    #[serde(default)]
    pub files_seen: u64,
    pub denied_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanProgress {
    pub scan_id: String,
    pub current_path: String,
    pub dirs_scanned: u64,
    pub files_seen: u64,
    pub entries_found: u64,
    pub done: bool,
    pub cancelled: bool,
    /// True while the scan is paused by the user.
    #[serde(default)]
    pub paused: bool,
}

/// One selectable scan target shown on the Scan page. Targets are grouped
/// by `drive` in the UI: the system drive gets granular folder entries,
/// other drives are offered as whole-drive roots only.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanTarget {
    pub path: String,
    /// Drive root this target belongs to, e.g. "C:\\".
    pub drive: String,
    /// "drive" (whole drive root) | "system" | "user"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledApp {
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub install_location: Option<String>,
    pub uninstall_command: Option<String>,
    pub estimated_size_bytes: Option<u64>,
    pub registry_key: Option<String>,
    pub install_date: Option<String>,
    /// "desktop" (registry) or "store" (MSIX/Appx) or "registry_orphan"
    pub kind: String,
    /// Extra context - e.g. why a registry entry is an orphan.
    #[serde(default)]
    pub note: Option<String>,
    /// Classified as a game (launcher, publisher, path or engine markers).
    #[serde(default)]
    pub is_game: bool,
    /// Not seen at the previous scan (installed since then).
    #[serde(default)]
    pub is_new: bool,
    /// When DFM first saw this app (unix secs; 0 = baseline/first scan).
    #[serde(default)]
    pub first_seen_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColumnPref {
    pub table_id: String,
    pub column_id: String,
    pub width: Option<i64>,
    pub visible: bool,
    pub order_index: i64,
}

/// A community language pack found in `<app_data>/langs/<id>.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomLang {
    /// File stem, e.g. "de".
    pub id: String,
    /// Display name - the file's optional "_label" key, else the stem.
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformInfo {
    pub mode: String,
    pub is_windows: bool,
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardData {
    pub drives: Vec<DriveInfo>,
    pub last_scan_at: Option<i64>,
    pub last_scan_id: Option<String>,
    pub green_bytes: u64,
    pub yellow_bytes: u64,
    pub red_bytes: u64,
    pub green_count: u64,
    pub yellow_count: u64,
    pub red_count: u64,
    pub top_folders: Vec<FolderEntry>,
    pub top_files: Vec<FileEntry>,
    pub protected_areas: Vec<FolderEntry>,
    pub denied_count: u64,
    /// Totals seen during the last scan (top_* lists are truncated).
    #[serde(default)]
    pub total_folders: u64,
    #[serde(default)]
    pub total_files: u64,
}
