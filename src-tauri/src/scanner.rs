use crate::classifier::{classify, is_protected_path};
use crate::types::{FileEntry, FolderEntry, ScanProgress, ScanReport};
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
                        out.push(FileEntry {
                            path: path.to_string_lossy().to_string(),
                            name: dir_name(&path),
                            parent_path: parent_string(&path),
                            size_bytes: meta.len(),
                            modified_at: meta.modified().map(unix_secs).unwrap_or(0),
                            exists: true,
                            last_verified_at: 0,
                        });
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
    let mut dirs_scanned: u64 = 0;
    let mut files_seen: u64 = 0;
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
                owner_app: c.owner_app,
                confidence: c.confidence,
                is_ignored: false,
                note: Some("protected - deep scan skipped".to_string()),
                exists: true,
                last_verified_at: 0,
            });
            continue;
        }
        if root.is_file() {
            if let Ok(meta) = root.metadata() {
                report.files.push(FileEntry {
                    path: root.to_string_lossy().to_string(),
                    name: dir_name(&root),
                    parent_path: parent_string(&root),
                    size_bytes: meta.len(),
                    modified_at: meta.modified().map(unix_secs).unwrap_or(0),
                    exists: true,
                    last_verified_at: 0,
                });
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
                files_seen += 1;
                if let Ok(meta) = child.metadata() {
                    if meta.len() >= LARGE_FILE_MIN_BYTES {
                        report.files.push(FileEntry {
                            path: path.to_string_lossy().to_string(),
                            name: dir_name(&path),
                            parent_path: parent_string(&path),
                            size_bytes: meta.len(),
                            modified_at: meta.modified().map(unix_secs).unwrap_or(0),
                            exists: true,
                            last_verified_at: 0,
                        });
                    }
                }
                continue;
            }
            if !ft.is_dir() {
                continue;
            }

            let name = dir_name(&path);
            let c = classify(&path, &name);
            let protected = c.risk.as_str() == "red";
            let mut progress_cb =
                |p: &Path| progress(p, dirs_scanned, files_seen, report.folders.len() as u64);
            let stats = if protected {
                // RED: record the folder but do not descend.
                None
            } else {
                measure_dir(&path, cancel, &mut denied, &mut |p| progress_cb(p))
            };
            match stats {
                Some(s) => {
                    dirs_scanned += s.folders + 1;
                    files_seen += s.files;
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
                            owner_app: c.owner_app,
                            confidence: c.confidence,
                            is_ignored: false,
                            note: None,
                            exists: true,
                            last_verified_at: 0,
                        });
                    }
                }
                None => {
                    if protected {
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
                                owner_app: c.owner_app,
                                confidence: c.confidence,
                                is_ignored: false,
                                note: Some("protected - deep scan skipped".to_string()),
                                exists: true,
                                last_verified_at: 0,
                            });
                        }
                    } else {
                        // cancelled mid-measure
                        break 'outer;
                    }
                }
            }
            // Also sweep large files one level inside the child to catch
            // items like <child>/subdir/big.iso cheaply.
            collect_large_files(&path, cancel, &mut denied, &mut report.files, &mut |p| {
                progress(p, dirs_scanned, files_seen, report.folders.len() as u64)
            });
        }
    }

    report.cancelled = cancel.load(Ordering::Relaxed);
    report.finished_at = unix_secs(SystemTime::now());
    report.denied_paths = denied;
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
        let report = run_scan(&[tmp.path().to_string_lossy().to_string()], &cancel, |_| {});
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
        let report = run_scan(&[tmp.path().to_string_lossy().to_string()], &cancel, |_| {});
        assert!(report.cancelled);
        assert!(report.folders.is_empty());
    }
}
