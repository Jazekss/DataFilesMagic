use crate::classifier::{classify, is_protected_path};
use crate::types::{FileEntry, FolderEntry, InstalledApp, ScanProgress, ScanReport};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Files at or above this size are reported in the "largest files" list.
pub const LARGE_FILE_MIN_BYTES: u64 = 50 * 1024 * 1024; // 50 MB
const MAX_FILE_ENTRIES: usize = 2_000;

fn unix_secs(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn file_modified_secs(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .map(unix_secs)
        .unwrap_or(0)
}

fn dir_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn parent_string(path: &Path) -> String {
    path.parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// File entries inherit owner/type/risk from the directory containing
/// them - a big file inside `Discord\Cache` is attributed to Discord.
fn file_entry(path: &Path, size: u64, modified: i64) -> FileEntry {
    let parent = path.parent().map(|p| p.to_path_buf());
    let pc = parent.as_ref().map(|p| classify(p, &dir_name(p)));
    FileEntry {
        path: path.to_string_lossy().to_string(),
        name: dir_name(path),
        parent_path: parent_string(path),
        size_bytes: size,
        modified_at: modified,
        owner_app: pc.as_ref().and_then(|c| c.owner_app.clone()),
        detected_type: pc
            .as_ref()
            .map(|c| c.detected_type.clone())
            .unwrap_or_else(|| "file".to_string()),
        risk: pc
            .map(|c| c.risk.as_str().to_string())
            .unwrap_or_else(|| "yellow".to_string()),
        exists: true,
        last_verified_at: 0,
    }
}

struct WalkStats {
    size: u64,
    files: u64,
    folders: u64,
}

/// Recursively measures a directory without following symlinks/junctions.
/// Returns `None` when cancelled mid-walk. Denied subdirectories are
/// collected into `denied` and skipped.
fn measure_dir(
    root: &Path,
    cancel: &AtomicBool,
    denied: &mut Vec<String>,
    progress: &mut impl FnMut(&Path),
) -> Option<WalkStats> {
    let mut stats = WalkStats {
        size: 0,
        files: 0,
        folders: 0,
    };
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut tick = 0u32;

    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        tick = tick.wrapping_add(1);
        if tick.is_multiple_of(64) {
            progress(&dir);
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => {
                denied.push(dir.to_string_lossy().to_string());
                continue;
            }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let ft = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if ft.is_symlink() {
                continue; // never follow links/junctions
            }
            if ft.is_dir() {
                if is_protected_path(&path) {
                    // Protected folders are not scanned deep.
                    continue;
                }
                stats.folders += 1;
                stack.push(path);
            } else if ft.is_file() {
                stats.files += 1;
                stats.size += entry.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    Some(stats)
}

/// Collects large files under a root (bounded, for "Largest files").
fn collect_large_files(
    root: &Path,
    cancel: &AtomicBool,
    denied: &mut Vec<String>,
    out: &mut Vec<FileEntry>,
    progress: &mut impl FnMut(&Path),
) {
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut tick = 0u32;
    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) || out.len() >= MAX_FILE_ENTRIES {
            return;
        }
        tick = tick.wrapping_add(1);
        if tick.is_multiple_of(64) {
            progress(&dir);
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => {
                denied.push(dir.to_string_lossy().to_string());
                continue;
            }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let ft = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                if is_protected_path(&path) {
                    continue;
                }
                stack.push(path);
            } else if ft.is_file() {
                if let Ok(meta) = entry.metadata() {
                    if meta.len() >= LARGE_FILE_MIN_BYTES {
                        out.push(file_entry(
                            &path,
                            meta.len(),
                            meta.modified().map(unix_secs).unwrap_or(0),
                        ));
                    }
                }
            }
        }
    }
}

/// Scans one level deep inside each target root: every direct child
/// directory becomes a `FolderEntry` with its recursive size, and large
/// files anywhere under the target are collected.
///
/// This is read-only: nothing is created, moved, or deleted.
pub fn run_scan(
    targets: &[String],
    private: &std::collections::HashMap<String, String>,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(ScanProgress),
) -> ScanReport {
    let scan_id = format!("scan-{}", unix_secs(SystemTime::now()));
    let started = unix_secs(SystemTime::now());
    let mut report = ScanReport {
        scan_id: scan_id.clone(),
        started_at: started,
        targets: targets.to_vec(),
        ..Default::default()
    };
    let mut denied: Vec<String> = Vec::new();
    let mut dirs_scanned_live: u64 = 0;
    let mut files_seen_live: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_millis(500);
    let mut seen_paths: HashSet<String> = HashSet::new();

    let mut progress = |path: &Path, dirs: u64, files: u64, entries: u64| {
        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            on_progress(ScanProgress {
                scan_id: scan_id.clone(),
                current_path: path.to_string_lossy().to_string(),
                dirs_scanned: dirs,
                files_seen: files,
                entries_found: entries,
                done: false,
                cancelled: false,
            });
        }
    };

    'outer: for target in targets {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let root = PathBuf::from(target);
        if !root.exists() {
            denied.push(format!("{} (not found)", target));
            continue;
        }
        if is_protected_path(&root) {
            let name = dir_name(&root);
            let c = classify(&root, &name);
            report.folders.push(FolderEntry {
                path: root.to_string_lossy().to_string(),
                name,
                parent_path: parent_string(&root),
                size_bytes: 0,
                file_count: 0,
                folder_count: 0,
                modified_at: file_modified_secs(&root),
                detected_type: c.detected_type,
                risk: c.risk.as_str().to_string(),
                owner_app: c.owner_app.clone(),
                owner_source: c.owner_app.as_ref().map(|_| "rules".to_string()),
                confidence: c.confidence,
                is_ignored: false,
                note: Some("protected - deep scan skipped".to_string()),
                exists: true,
                last_verified_at: 0,
                first_seen_at: None,
            });
            continue;
        }
        if root.is_file() {
            if let Ok(meta) = root.metadata() {
                report.files.push(file_entry(
                    &root,
                    meta.len(),
                    meta.modified().map(unix_secs).unwrap_or(0),
                ));
            }
            continue;
        }

        // Enumerate direct children of the target root.
        let children = match fs::read_dir(&root) {
            Ok(c) => c,
            Err(_) => {
                denied.push(root.to_string_lossy().to_string());
                continue;
            }
        };

        for child in children.flatten() {
            if cancel.load(Ordering::Relaxed) {
                break 'outer;
            }
            let path = child.path();
            let ft = match child.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_file() {
                files_seen_live += 1;
                if let Ok(meta) = child.metadata() {
                    if meta.len() >= LARGE_FILE_MIN_BYTES {
                        report.files.push(file_entry(
                            &path,
                            meta.len(),
                            meta.modified().map(unix_secs).unwrap_or(0),
                        ));
                    }
                }
                continue;
            }
            if !ft.is_dir() {
                continue;
            }

            // User-flagged private folders: "ignore" drops them entirely,
            // "noscan" lists the folder but never looks inside, "count"
            // still measures it (children are never listed as entries).
            let priv_mode = private.get(&path.to_string_lossy().to_lowercase());
            if priv_mode.is_some_and(|m| m == "ignore") {
                continue;
            }
            let priv_noscan = priv_mode.is_some_and(|m| m == "noscan");

            let name = dir_name(&path);
            let c = classify(&path, &name);
            let protected = c.risk.as_str() == "red";
            let mut progress_cb = |p: &Path| {
                progress(
                    p,
                    dirs_scanned_live,
                    files_seen_live,
                    report.folders.len() as u64,
                )
            };
            let stats = if protected || priv_noscan {
                // RED/private: record the folder but do not descend.
                None
            } else {
                measure_dir(&path, cancel, &mut denied, &mut |p| progress_cb(p))
            };
            match stats {
                Some(s) => {
                    dirs_scanned_live += s.folders + 1;
                    files_seen_live += s.files;
                    if seen_paths.insert(path.to_string_lossy().to_lowercase()) {
                        report.folders.push(FolderEntry {
                            path: path.to_string_lossy().to_string(),
                            name,
                            parent_path: parent_string(&path),
                            size_bytes: s.size,
                            file_count: s.files,
                            folder_count: s.folders,
                            modified_at: file_modified_secs(&path),
                            detected_type: c.detected_type,
                            risk: c.risk.as_str().to_string(),
                            owner_app: c.owner_app.clone(),
                            owner_source: c.owner_app.as_ref().map(|_| "rules".to_string()),
                            confidence: c.confidence,
                            is_ignored: false,
                            note: None,
                            exists: true,
                            last_verified_at: 0,
                            first_seen_at: None,
                        });
                    }
                }
                None => {
                    if protected || priv_noscan {
                        if seen_paths.insert(path.to_string_lossy().to_lowercase()) {
                            report.folders.push(FolderEntry {
                                path: path.to_string_lossy().to_string(),
                                name,
                                parent_path: parent_string(&path),
                                size_bytes: 0,
                                file_count: 0,
                                folder_count: 0,
                                modified_at: file_modified_secs(&path),
                                detected_type: c.detected_type,
                                risk: c.risk.as_str().to_string(),
                                owner_app: c.owner_app.clone(),
                                owner_source: c.owner_app.as_ref().map(|_| "rules".to_string()),
                                confidence: c.confidence,
                                is_ignored: false,
                                note: Some(if priv_noscan {
                                    "private - contents not scanned".to_string()
                                } else {
                                    "protected - deep scan skipped".to_string()
                                }),
                                exists: true,
                                last_verified_at: 0,
                                first_seen_at: None,
                            });
                        }
                    } else {
                        // cancelled mid-measure
                        break 'outer;
                    }
                }
            }
            // Also sweep large files one level inside the child to catch
            // items like <child>/subdir/big.iso cheaply. Private folders in
            // "noscan"/"ignore" mode never get swept.
            if priv_mode.is_none() || priv_mode.is_some_and(|m| m == "count") {
                collect_large_files(&path, cancel, &mut denied, &mut report.files, &mut |p| {
                    progress(
                        p,
                        dirs_scanned_live,
                        files_seen_live,
                        report.folders.len() as u64,
                    )
                });
            }
        }
    }

    report.cancelled = cancel.load(Ordering::Relaxed);
    report.finished_at = unix_secs(SystemTime::now());
    report.denied_paths = denied;
    report.dirs_scanned = dirs_scanned_live;
    report.files_seen = files_seen_live;
    for f in &mut report.folders {
        f.last_verified_at = report.finished_at;
    }
    for f in &mut report.files {
        f.last_verified_at = report.finished_at;
    }
    report
        .folders
        .sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    report
        .files
        .sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    report.files.truncate(MAX_FILE_ENTRIES);
    report
}

/// Matches scanned folders to installed applications (confidence in
/// parentheses):
///
/// 1. the folder sits inside an app's recorded install location (95);
/// 2. exact normalised name match (85);
/// 3. publisher match (70);
/// 4. fuzzy name contains-match, min 4 chars (60).
///
/// Store apps share the same tiers.
fn find_owner<'a>(
    path: &str,
    name: &str,
    apps: &'a [InstalledApp],
) -> Option<(&'a InstalledApp, u8, &'static str)> {
    let pl = path.to_lowercase().replace('/', "\\");
    for a in apps {
        if let Some(loc) = &a.install_location {
            let ll = loc.trim_end_matches('\\').to_lowercase();
            if ll.len() > 3 && (pl == ll || pl.starts_with(&format!("{}\\", ll))) {
                return Some((
                    a,
                    95,
                    if a.kind == "store" {
                        "store"
                    } else {
                        "install_location"
                    },
                ));
            }
        }
    }
    let norm = |s: &str| -> String {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect()
    };
    let nn = norm(name);
    if nn.len() < 3 {
        return None;
    }
    for a in apps {
        if norm(&a.name) == nn {
            return Some((
                a,
                85,
                if a.kind == "store" {
                    "store"
                } else {
                    "registry_name"
                },
            ));
        }
    }
    for a in apps {
        if let Some(p) = &a.publisher {
            if norm(p) == nn && nn.len() >= 4 {
                return Some((a, 70, "publisher"));
            }
        }
    }
    if nn.len() >= 4 {
        for a in apps {
            let an = norm(&a.name);
            if an.len() >= 4 && (nn.contains(&an) || an.contains(&nn)) {
                return Some((
                    a,
                    60,
                    if a.kind == "store" {
                        "store"
                    } else {
                        "registry_name_fuzzy"
                    },
                ));
            }
        }
    }
    None
}

/// Detects portable apps and games by marker files inside the folder
/// itself (no recursion, no writes):
/// steam_appid.txt / UnityPlayer.dll / *_Data / *.uproject /
/// Saved\SaveGames / app.asar / package.json / tauri.conf.json / *.exe
fn detect_markers(path: &str, name: &str) -> Option<(&'static str, String, u8, &'static str)> {
    let p = Path::new(path);
    let rd = fs::read_dir(p).ok()?;
    let mut names = Vec::new();
    for e in rd.flatten().take(400) {
        names.push(e.file_name().to_string_lossy().to_lowercase());
    }
    let has = |s: &str| names.iter().any(|n| n == s);
    let ends = |s: &str| names.iter().any(|n| n.ends_with(s));
    if has("steam_appid.txt") {
        return Some(("game_data", name.to_string(), 80, "steam"));
    }
    if has("unityplayer.dll") || ends("_data") {
        return Some(("game_data", name.to_string(), 75, "unity"));
    }
    if ends(".uproject") {
        return Some(("game_data", name.to_string(), 75, "unreal"));
    }
    if has("saved") {
        if let Ok(sd) = fs::read_dir(p.join("Saved")) {
            let sub: Vec<String> = sd
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_lowercase())
                .collect();
            if sub
                .iter()
                .any(|s| s == "savegames" || s == "logs" || s == "crashes")
            {
                return Some(("game_data", name.to_string(), 70, "unreal"));
            }
        }
    }
    if has("app.asar") || has("package.json") || has("tauri.conf.json") {
        return Some(("app_data", name.to_string(), 65, "electron"));
    }
    if ends(".exe") {
        return Some(("portable_app", name.to_string(), 55, "portable"));
    }
    None
}

/// Fills `owner_app`/`owner_source` for unowned entries using the
/// installed-apps list plus folder marker detection. Never touches RED.
/// Runs post-scan on real Windows only; mock/demo data is already owned.
pub fn enrich_owners(report: &mut ScanReport, apps: &[InstalledApp]) {
    for f in report.folders.iter_mut() {
        if f.owner_app.is_some() || f.risk == "red" {
            continue;
        }
        if let Some((app, conf, source)) = find_owner(&f.path, &f.name, apps) {
            f.owner_app = Some(app.name.clone());
            f.owner_source = Some(source.to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = "app_data".to_string();
            }
            continue;
        }
        if let Some((dtype, owner, conf, source)) = detect_markers(&f.path, &f.name) {
            f.owner_app = Some(owner);
            f.owner_source = Some(source.to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = dtype.to_string();
            }
        }
    }
}
/// Re-checks that every entry path still exists. Entries that vanished get
/// `exists = false` and `note = "Path not found"` instead of disappearing.
pub fn verify_report(report: &mut ScanReport) {
    let now = unix_secs(SystemTime::now());
    for f in &mut report.folders {
        let exists = Path::new(&f.path).exists();
        f.exists = exists;
        f.last_verified_at = now;
        if !exists && f.note.is_none() {
            f.note = Some("Path not found".to_string());
        }
    }
    for f in &mut report.files {
        f.exists = Path::new(&f.path).exists();
        f.last_verified_at = now;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{create_dir_all, write};

    fn build_fixture() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        create_dir_all(root.join("Discord/GPUCache")).unwrap();
        write(root.join("Discord/GPUCache/a.bin"), vec![0u8; 1024]).unwrap();
        create_dir_all(root.join("Game/Saved/SaveGames")).unwrap();
        write(root.join("Game/Saved/SaveGames/s1.sav"), vec![0u8; 2048]).unwrap();
        // Sparse 60 MB file - fast to create, big enough for "large files".
        fs::File::create(root.join("big.iso"))
            .unwrap()
            .set_len(60 * 1024 * 1024)
            .unwrap();
        tmp
    }

    #[test]
    fn measures_folder_size_and_counts() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        create_dir_all(root.join("A/B/C")).unwrap();
        write(root.join("A/B/C/f.txt"), b"hello").unwrap();
        write(root.join("A/f2.txt"), b"world!").unwrap();

        let cancel = AtomicBool::new(false);
        let mut denied = Vec::new();
        let stats = measure_dir(&root.join("A"), &cancel, &mut denied, &mut |_| {}).unwrap();
        assert_eq!(stats.size, 11);
        assert_eq!(stats.files, 2);
        assert_eq!(stats.folders, 2);
        assert!(denied.is_empty());
    }

    #[test]
    fn scan_produces_classified_entries() {
        let tmp = build_fixture();
        let cancel = AtomicBool::new(false);
        let report = run_scan(
            &[tmp.path().to_string_lossy().to_string()],
            &std::collections::HashMap::new(),
            &cancel,
            |_| {},
        );
        assert!(!report.cancelled);
        assert!(report
            .folders
            .iter()
            .any(|f| f.name == "Discord" || f.detected_type == "unknown"));
        // direct child "Game" is scanned; deeper entries are aggregated into it
        assert!(report.folders.iter().any(|f| f.name == "Game"));
        assert!(report.files.iter().any(|f| f.name == "big.iso"));
    }

    #[test]
    fn scan_can_be_cancelled() {
        let tmp = build_fixture();
        let cancel = AtomicBool::new(true); // cancelled before start
        let report = run_scan(
            &[tmp.path().to_string_lossy().to_string()],
            &std::collections::HashMap::new(),
            &cancel,
            |_| {},
        );
        assert!(report.cancelled);
        assert!(report.folders.is_empty());
    }

    fn app(name: &str, loc: Option<&str>) -> InstalledApp {
        InstalledApp {
            name: name.to_string(),
            publisher: None,
            version: None,
            install_location: loc.map(|s| s.to_string()),
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "desktop".into(),
        }
    }

    #[test]
    fn enrich_owners_matches_by_name_and_install_location() {
        let mut report = ScanReport {
            folders: vec![
                FolderEntry {
                    path: r"C:\Users\u\AppData\Roaming\Discord".into(),
                    name: "Discord".into(),
                    parent_path: r"C:\Users\u\AppData\Roaming".into(),
                    size_bytes: 0,
                    file_count: 0,
                    folder_count: 0,
                    modified_at: 0,
                    detected_type: "unknown".into(),
                    risk: "yellow".into(),
                    owner_app: None,
                    owner_source: None,
                    confidence: 20,
                    is_ignored: false,
                    note: None,
                    exists: true,
                    last_verified_at: 0,
                    first_seen_at: None,
                },
                FolderEntry {
                    path: r"C:\Program Files\Steam\steamapps".into(),
                    name: "steamapps".into(),
                    parent_path: r"C:\Program Files\Steam".into(),
                    size_bytes: 0,
                    file_count: 0,
                    folder_count: 0,
                    modified_at: 0,
                    detected_type: "unknown".into(),
                    risk: "yellow".into(),
                    owner_app: None,
                    owner_source: None,
                    confidence: 20,
                    is_ignored: false,
                    note: None,
                    exists: true,
                    last_verified_at: 0,
                    first_seen_at: None,
                },
            ],
            ..Default::default()
        };
        let apps = vec![
            app("Discord", Some(r"C:\Users\u\AppData\Local\Discord")),
            app("Steam", Some(r"C:\Program Files\Steam")),
        ];
        enrich_owners(&mut report, &apps);
        assert_eq!(report.folders[0].owner_app.as_deref(), Some("Discord"));
        assert_eq!(report.folders[0].detected_type, "app_data");
        assert_eq!(report.folders[1].owner_app.as_deref(), Some("Steam"));
    }

    #[test]
    fn enrich_owners_never_touches_red_entries() {
        let mut report = ScanReport {
            folders: vec![FolderEntry {
                path: r"C:\Windows".into(),
                name: "Windows".into(),
                parent_path: r"C:\".into(),
                size_bytes: 0,
                file_count: 0,
                folder_count: 0,
                modified_at: 0,
                detected_type: "system_area".into(),
                risk: "red".into(),
                owner_app: None,
                owner_source: None,
                confidence: 99,
                is_ignored: false,
                note: None,
                exists: true,
                last_verified_at: 0,
                first_seen_at: None,
            }],
            ..Default::default()
        };
        let apps = vec![app("Windows Tools", None)];
        enrich_owners(&mut report, &apps);
        assert!(report.folders[0].owner_app.is_none());
    }
}
