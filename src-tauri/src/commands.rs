use crate::db;
use crate::identify;
use crate::platform;
use crate::registry_apps;
use crate::scanner;
use crate::state::AppState;
use crate::types::{
    ColumnPref, CustomLang, DashboardData, DriveInfo, InstalledApp, PlatformInfo, ScanProgress,
    ScanReport, ScanTarget,
};
use crate::types::FolderEntry;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command(async)]
pub fn get_platform_info() -> PlatformInfo {
    PlatformInfo {
        mode: platform::mode().to_string(),
        is_windows: platform::is_windows(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command(async)]
pub fn get_drives(state: State<AppState>) -> Vec<DriveInfo> {
    let mock = state
        .db
        .get_setting("use_mock_data")
        .map(|v| v == "1" || v == "true")
        .unwrap_or(false);
    if platform::use_mock_data(mock) {
        platform::mock::mock_drives()
    } else {
        crate::drives::list_drives()
    }
}

#[tauri::command(async)]
pub fn get_default_targets() -> Vec<String> {
    platform::default_scan_targets()
}

/// Structured scan targets grouped by drive for the Scan page UI.
#[tauri::command(async)]
pub fn get_scan_targets() -> Vec<ScanTarget> {
    platform::scan_targets()
}

#[tauri::command(async)]
pub fn get_appdata_roots() -> Vec<String> {
    if platform::is_windows() {
        platform::windows::appdata_roots()
    } else {
        platform::mock::appdata_roots()
    }
}

#[tauri::command]
/// `merge = true` merges the result into the previous report instead of
/// replacing it (used by "Scan & add" for a single newly added folder).
pub fn start_scan(
    app: AppHandle,
    state: State<AppState>,
    targets: Vec<String>,
    merge: Option<bool>,
) -> Result<String, String> {
    if targets.is_empty() {
        return Err("no scan targets".to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);
    state.pause.store(false, Ordering::SeqCst);

    let scan_id = format!(
        "scan-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );

    let cancel = Arc::clone(&state.cancel);
    let pause = Arc::clone(&state.pause);
    let status = Arc::clone(&state.status);
    let last = Arc::clone(&state.last);
    let db = Arc::clone(&state.db);
    let mock = db
        .get_setting("use_mock_data")
        .map(|v| v == "1" || v == "true")
        .unwrap_or(false);
    let use_mock = platform::use_mock_data(mock);
    let sid = scan_id.clone();

    std::thread::spawn(move || {
        let app_for_events = app.clone();
        let mut emit = move |p: ScanProgress| {
            *status.lock() = Some(p.clone());
            let _ = app_for_events.emit("scan-progress", &p);
        };

        let mut report = if use_mock {
            let r = platform::mock::mock_report();
            emit(ScanProgress {
                scan_id: sid.clone(),
                current_path: r.targets.join(" ; "),
                dirs_scanned: r.folders.len() as u64,
                files_seen: r.files.len() as u64,
                entries_found: r.folders.len() as u64,
                done: false,
                cancelled: false,
                paused: false,
            });
            r
        } else {
            // Private folders configured by the user (path -> mode:
            // ignore / noscan / count).
            let private = private_map(&db);
            // Inventory BEFORE the scan: known install roots let the
            // scanner treat an app/game directory as one measured unit
            // instead of itemizing its internal subfolders.
            let apps = if platform::is_windows() {
                gather_apps(&db)
            } else {
                Vec::new()
            };
            {
                let keys: Vec<String> = apps.iter().map(app_key).collect();
                db.record_seen_apps(&keys, now_secs());
            }
            let mut app_roots = app_root_map(&apps);
            // Extra data folders the user attached to a custom app
            // (AppData / Documents roots in the add dialog) are treated
            // as owned units just like install locations.
            app_roots.extend(custom_aux_roots(&db));
            // Publisher index doubles in the scanner (AppData vendor
            // containers) and the post-scan owner attribution.
            let pubs = crate::publishers::publisher_index(&publisher_text(&db));
            let cache_days = sys_cache_days(&db);
            scanner::set_sys_size_cache(load_sys_cache(&db, cache_days));
            let mut r = scanner::run_scan(
                &targets, &private, &app_roots, &pubs, &cancel, &pause, &mut emit,
            );
            scanner::set_sys_size_cache(None);
            if !r.cancelled {
                store_sys_cache(&db, &r, cache_days);
            }
            // Post-scan: attribute folders to installed applications
            // (name/path matching, portable/game marker files, exe
            // version info, known-publisher DB).
            if platform::is_windows() {
                scanner::enrich_owners(&mut r, &apps, &pubs);
            }
            r
        };
        report.scan_id = sid.clone();

        // "New since last scan": a persistent seen-paths table survives
        // scans of different areas; the first scan of an area is only a
        // baseline (nothing highlighted).
        if !report.cancelled || !report.folders.is_empty() {
            let now = report.finished_at.max(1);
            let paths: Vec<String> = report.folders.iter().map(|f| f.path.clone()).collect();
            let seen = db.record_seen_paths(&targets, &paths, now);
            for f in &mut report.folders {
                let k = f.path.trim_end_matches(['\\', '/']).to_lowercase();
                let fs = seen.get(&k).copied().unwrap_or(0);
                f.first_seen_at = if fs > 0 { Some(fs) } else { None };
                f.is_new = fs == now;
            }
        }

        // Incremental scans (e.g. "Scan & add" on one folder) merge into
        // the previous report instead of wiping it.
        if merge.unwrap_or(false) {
            if let Some(prev) = db.load_last_report() {
                let mut merged = scanner::merge_reports(prev, report);
                merged.scan_id = sid.clone();
                report = merged;
            }
        }

        // Persist folder results and apply ignored flags + user overrides.
        let ignored = db.ignored_paths();
        for f in &mut report.folders {
            if ignored.contains(&f.path) {
                f.is_ignored = true;
            }
        }
        apply_user_overrides(&mut report, &db);
        dlog!(
            "INFO",
            "scan",
            "finished {} targets={:?} folders={} files={} denied={} no_owner={} new={} cancelled={} took={}s",
            report.scan_id,
            report.targets,
            report.folders.len(),
            report.files.len(),
            report.denied_paths.len(),
            report.folders.iter().filter(|f| f.owner_app.is_none()).count(),
            report.folders.iter().filter(|f| f.is_new).count(),
            report.cancelled,
            report.finished_at - report.started_at
        );
        db.insert_scan_results(&report.scan_id, report.finished_at, &report.folders);
        // Persist the full report so results survive reload/restart.
        db.save_report(&report);

        emit(ScanProgress {
            scan_id: report.scan_id.clone(),
            current_path: String::new(),
            dirs_scanned: report
                .folders
                .iter()
                .map(|f| f.folder_count + 1)
                .sum::<u64>(),
            files_seen: report.folders.iter().map(|f| f.file_count).sum::<u64>(),
            entries_found: report.folders.len() as u64,
            done: true,
            cancelled: report.cancelled,
            paused: false,
        });
        *last.lock() = Some(report);
    });

    Ok(scan_id)
}

#[tauri::command(async)]
pub fn cancel_scan(state: State<AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
    // Unpause so a paused scan can observe the cancel flag and exit.
    state.pause.store(false, Ordering::SeqCst);
}

/// Pauses the running scan (it waits between folders until resumed).
/// Also flags the cached progress so the UI switches immediately.
#[tauri::command(async)]
pub fn pause_scan(app: AppHandle, state: State<AppState>) {
    state.pause.store(true, Ordering::SeqCst);
    let mut s = state.status.lock();
    if let Some(p) = s.as_mut() {
        p.paused = true;
        let _ = app.emit("scan-progress", p.clone());
    }
}

/// Resumes a paused scan.
#[tauri::command(async)]
pub fn resume_scan(app: AppHandle, state: State<AppState>) {
    state.pause.store(false, Ordering::SeqCst);
    let mut s = state.status.lock();
    if let Some(p) = s.as_mut() {
        p.paused = false;
        let _ = app.emit("scan-progress", p.clone());
    }
}

#[tauri::command(async)]
pub fn get_scan_status(state: State<AppState>) -> Option<ScanProgress> {
    state.status.lock().clone()
}

/// Last scan report: session cache first, then the persisted copy in
/// SQLite so results survive reload/restart. Paths are re-verified on
/// Windows so stale entries get flagged instead of disappearing.
fn last_report(state: &State<AppState>) -> Option<ScanReport> {
    let mut cached = state.last.lock().clone();
    if cached.is_none() {
        cached = state.db.load_last_report();
        if let Some(r) = &cached {
            *state.last.lock() = Some(r.clone());
        }
    }
    if let Some(r) = cached.as_mut() {
        if platform::is_windows() {
            scanner::verify_report(r);
        }
        apply_user_overrides(r, &state.db);
    }
    cached
}

/// Days a cached system-folder size stays valid (0 = always re-measure).
fn sys_cache_days(db: &db::Db) -> i64 {
    db.get_setting("scan.sysCacheDays")
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(7)
        .clamp(0, 365)
}

fn load_sys_cache(
    db: &db::Db,
    days: i64,
) -> Option<std::collections::HashMap<String, (u64, u64, u64, i64)>> {
    if days <= 0 {
        return None;
    }
    let raw = db.get_setting("sysSizeCache")?;
    let all: std::collections::HashMap<String, (u64, u64, u64, i64)> =
        serde_json::from_str(&raw).ok()?;
    let min = now_secs() - days * 86_400;
    Some(all.into_iter().filter(|(_, v)| v.3 >= min).collect())
}

/// Remembers freshly measured big protected folders for later scans.
/// Cached entries keep their original timestamp, so they still expire.
fn store_sys_cache(db: &db::Db, r: &ScanReport, days: i64) {
    if days <= 0 {
        return;
    }
    let mut all: std::collections::HashMap<String, (u64, u64, u64, i64)> = db
        .get_setting("sysSizeCache")
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    let now = now_secs();
    for f in &r.folders {
        if f.risk != "red" || f.size_bytes < scanner::SYS_CACHE_MIN_BYTES {
            continue;
        }
        if f.note.as_deref().is_some_and(|n| n.starts_with(scanner::SYS_CACHE_NOTE)) {
            continue;
        }
        all.insert(
            f.path.trim_end_matches('\\').to_lowercase(),
            (f.size_bytes, f.file_count, f.folder_count, now),
        );
    }
    if let Ok(j) = serde_json::to_string(&all) {
        db.set_setting("sysSizeCache", &j);
    }
}

/// Safe Cleanup: empties GREEN folders (contents to the Recycle Bin).
#[tauri::command]
pub async fn empty_green_folders(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<crate::uninstall::CleanupReport, String> {
    let rep = tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        crate::uninstall::empty_green_dirs(&paths)
    })
        .await
        .map_err(|e| e.to_string())?;
    // Keep the stored report in step: emptied folders show what is left
    // (files in use) instead of their old size until the next scan.
    if !rep.remaining.is_empty() {
        let mut cached = state.last.lock().clone().or_else(|| state.db.load_last_report());
        if let Some(r) = cached.as_mut() {
            let left: std::collections::HashMap<String, (u64, u64)> = rep
                .remaining
                .iter()
                .map(|(p, f, b)| (p.to_lowercase(), (*f, *b)))
                .collect();
            for f in r.folders.iter_mut() {
                if let Some((files, bytes)) = left.get(&f.path.trim_end_matches(['\\', '/']).to_lowercase()) {
                    f.size_bytes = *bytes;
                    f.file_count = *files;
                    if *files == 0 {
                        f.folder_count = 0;
                    }
                }
            }
            state.db.save_report(r);
            *state.last.lock() = Some(r.clone());
        }
    }
    dlog!("INFO", "cleanup", "emptied freed={} skipped={} remaining={:?}", rep.freed_bytes, rep.skipped_bytes, rep.remaining);
    Ok(rep)
}

/// Frontend events for the test log (IPC calls, clicks, JS errors).
#[tauri::command(async)]
pub fn dev_log(level: String, area: String, msg: String) {
    crate::devlog::log(&level, &area, &msg);
}

#[derive(serde::Serialize)]
pub struct DevLogInfo {
    pub enabled: bool,
    pub file: Option<String>,
    pub dir: Option<String>,
}

#[tauri::command(async)]
pub fn dev_log_info() -> DevLogInfo {
    DevLogInfo {
        enabled: crate::devlog::enabled(),
        file: crate::devlog::current_file().map(|p| p.to_string_lossy().to_string()),
        dir: crate::devlog::dir().map(|p| p.to_string_lossy().to_string()),
    }
}

#[tauri::command(async)]
pub fn set_dev_log(state: State<AppState>, enabled: bool) {
    state.db.set_setting("devLog", if enabled { "1" } else { "0" });
    crate::devlog::set_enabled(enabled);
}

#[tauri::command(async)]
pub fn open_log_folder() -> Result<(), String> {
    let d = crate::devlog::dir().ok_or("no log folder")?;
    open_path(d.to_string_lossy().to_string())
}

/// Drops the cached system-folder sizes - the next scan re-measures them.
#[tauri::command(async)]
pub fn clear_sys_size_cache(state: State<AppState>) {
    state.db.set_setting("sysSizeCache", "{}");
}

/// Manual owner/category/note labels outrank every automatic signal.
fn apply_user_overrides(report: &mut ScanReport, db: &db::Db) {
    apply_manual_overrides(report, db);
    // Community rules only fill owners that nothing else found.
    let downloaded = db.get_setting("communityRules");
    let rules = crate::community::effective_rules(downloaded.as_deref());
    crate::community::apply(report, &rules);
    // Children of community-labelled folders inherit that owner too.
    scanner::attribute_system_and_parents(report);
    // Folders moved by DFM are junctions now - keep the flag fresh.
    for f in &mut report.folders {
        if !f.is_link && crate::mover::is_link(Path::new(&f.path)) {
            f.is_link = true;
        }
    }
}

fn apply_manual_overrides(report: &mut ScanReport, db: &db::Db) {
    let overrides = db.user_overrides();
    if overrides.is_empty() {
        return;
    }
    for f in &mut report.folders {
        if let Some((owner, category, note)) = overrides.get(&f.path.to_lowercase()) {
            if !owner.is_empty() && f.risk != "red" {
                f.owner_app = Some(owner.clone());
                f.owner_source = Some("user_label".to_string());
                f.confidence = 100;
            }
            match category.as_str() {
                "app" => f.detected_type = "app_data".to_string(),
                "game" => f.detected_type = "game_data".to_string(),
                "cache" => f.detected_type = "cache".to_string(),
                "save" => f.detected_type = "saves".to_string(),
                // The user's own files (photos, videos, documents...).
                "personal" => f.detected_type = "user_data".to_string(),
                "ignore" => f.is_ignored = true,
                _ => {}
            }
            if !note.is_empty() {
                f.note = Some(note.clone());
            }
        }
    }
}

#[tauri::command(async)]
pub fn get_last_report(state: State<AppState>) -> Option<ScanReport> {
    let report = last_report(&state);
    if report.is_some() {
        return report;
    }
    // Nothing scanned ever: on non-Windows hosts serve the mock report so
    // the UI is still explorable.
    if !platform::is_windows() {
        return Some(platform::mock::mock_report());
    }
    None
}

#[tauri::command(async)]
pub fn get_dashboard(state: State<AppState>) -> DashboardData {
    let drives = get_drives(state.clone());
    let last = last_report(&state);

    let mut data = DashboardData {
        drives,
        last_scan_at: None,
        last_scan_id: None,
        green_bytes: 0,
        yellow_bytes: 0,
        red_bytes: 0,
        green_count: 0,
        yellow_count: 0,
        red_count: 0,
        top_folders: Vec::new(),
        top_files: Vec::new(),
        protected_areas: Vec::new(),
        denied_count: 0,
        total_folders: 0,
        total_files: 0,
    };

    let report = last.or_else(|| {
        if platform::is_windows() {
            None
        } else {
            Some(platform::mock::mock_report())
        }
    });

    if let Some(r) = report {
        data.last_scan_at = Some(r.finished_at);
        data.last_scan_id = Some(r.scan_id);
        data.denied_count = r.denied_paths.len() as u64;
        data.total_folders = r.dirs_scanned.max(r.folders.len() as u64);
        data.total_files = r.files_seen.max(r.files.len() as u64);
        for f in &r.folders {
            match f.risk.as_str() {
                "green" => {
                    data.green_count += 1;
                    // Container rows carry their children's bytes - skip
                    // them in totals to avoid double counting.
                    if !f.is_container {
                        data.green_bytes += f.size_bytes;
                    }
                }
                "red" => {
                    data.red_count += 1;
                    if !f.is_container {
                        data.red_bytes += f.size_bytes;
                    }
                }
                _ => {
                    data.yellow_count += 1;
                    if !f.is_container {
                        data.yellow_bytes += f.size_bytes;
                    }
                }
            }
        }
        let mut folders = r.folders.clone();
        folders.sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
        data.top_folders = folders.iter().take(50).cloned().collect();
        data.protected_areas = r
            .folders
            .iter()
            .filter(|f| f.risk == "red")
            .cloned()
            .collect();
        data.top_files = r.files.iter().take(50).cloned().collect();
    }
    data
}

/// Program icons (PNG data URLs) for the app lists, keyed by the row id.
#[tauri::command]
pub async fn app_icons(
    items: Vec<crate::icons::IconRequest>,
) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::icons::icons_for(&items))
        .await
        .map_err(|e| e.to_string())
}

/// Explorer-style icons for a folder listing, keyed by path.
#[tauri::command]
pub async fn file_icons(
    items: Vec<crate::icons::FileIconRequest>,
) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::icons::file_icons_for(&items))
        .await
        .map_err(|e| e.to_string())
}

/// Creates one new, empty folder `name` inside `parent` and returns its
/// path. Refuses protected system locations, existing names and names
/// Windows does not allow. Nothing else on disk is touched.
#[tauri::command(async)]
pub fn create_folder(parent: String, name: String) -> Result<String, String> {
    let name = name.trim().trim_end_matches(['.', ' ']).to_string();
    const RESERVED: [&str; 22] = [
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
        "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.chars().any(|c| "\\/:*?\"<>|".contains(c) || (c as u32) < 32)
        || RESERVED.contains(&name.split('.').next().unwrap_or("").to_lowercase().as_str())
    {
        return Err("bad_name".to_string());
    }
    let parent_path = Path::new(&parent);
    if !parent_path.is_dir() {
        return Err("parent_missing".to_string());
    }
    let target = parent_path.join(&name);
    if crate::classifier::is_protected_path(parent_path) || crate::classifier::is_protected_path(&target) {
        return Err("protected".to_string());
    }
    if target.exists() {
        return Err("exists".to_string());
    }
    std::fs::create_dir(&target).map_err(|e| e.to_string())?;
    dlog!("INFO", "files", "created folder {}", target.display());
    Ok(target.to_string_lossy().to_string())
}

/// Shows a file or folder selected in an Explorer window (never opens or
/// runs the file itself).
#[tauri::command(async)]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err(format!("path does not exist: {}", path));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// One folder whose size changed between the previous and the last scan.
#[derive(Debug, Clone, serde::Serialize)]
pub struct FolderChange {
    pub path: String,
    pub name: String,
    pub owner_app: Option<String>,
    pub before: u64,
    pub after: u64,
    /// "grew" | "shrank" | "new" | "removed"
    pub kind: &'static str,
}

#[derive(Debug, Clone, serde::Serialize, Default)]
pub struct ScanChanges {
    /// Finish time of the scan compared against (None = no earlier scan).
    pub previous_at: Option<i64>,
    /// Totals over the areas both scans covered.
    pub total_before: u64,
    pub total_after: u64,
    pub new_count: u64,
    pub new_bytes: u64,
    pub removed_count: u64,
    pub removed_bytes: u64,
    /// Biggest changes first.
    pub changes: Vec<FolderChange>,
}

/// Compares the last scan with the one before it. Only folders under
/// targets both scans covered are compared, so scanning D: once and C:
/// the next time never shows all of C: as "new".
#[tauri::command(async)]
pub fn scan_changes(state: State<AppState>) -> ScanChanges {
    let mut out = ScanChanges::default();
    let Some(last) = last_report(&state) else {
        return out;
    };
    let Some((prev_at, prev_targets, prev_folders)) = state.db.load_previous_report(&last.scan_id)
    else {
        return out;
    };
    out.previous_at = Some(prev_at);
    let norm = |p: &str| p.trim_end_matches(['\\', '/']).to_lowercase();
    let prev_t: Vec<String> = prev_targets.iter().map(|t| norm(t)).collect();
    let common: Vec<String> = last
        .targets
        .iter()
        .map(|t| norm(t))
        .filter(|t| prev_t.contains(t))
        .collect();
    let covered = |p: &str| {
        let lp = norm(p);
        common
            .iter()
            .any(|t| lp == *t || lp.starts_with(&format!("{}\\", t)))
    };
    let leaf = |f: &FolderEntry| !f.is_container && !f.is_link && covered(&f.path);

    let before: HashMap<String, &FolderEntry> = prev_folders
        .iter()
        .filter(|f| leaf(f))
        .map(|f| (norm(&f.path), f))
        .collect();
    let mut seen: HashSet<String> = HashSet::new();
    for f in last.folders.iter().filter(|f| leaf(f)) {
        let k = norm(&f.path);
        out.total_after += f.size_bytes;
        let (b, kind) = match before.get(&k) {
            Some(p) => {
                seen.insert(k);
                out.total_before += p.size_bytes;
                let kind = if f.size_bytes > p.size_bytes { "grew" } else { "shrank" };
                (p.size_bytes, kind)
            }
            None => {
                out.new_count += 1;
                out.new_bytes += f.size_bytes;
                (0, "new")
            }
        };
        if b != f.size_bytes {
            out.changes.push(FolderChange {
                path: f.path.clone(),
                name: f.name.clone(),
                owner_app: f.owner_app.clone(),
                before: b,
                after: f.size_bytes,
                kind,
            });
        }
    }
    for (k, p) in &before {
        if seen.contains(k) {
            continue;
        }
        out.total_before += p.size_bytes;
        out.removed_count += 1;
        out.removed_bytes += p.size_bytes;
        out.changes.push(FolderChange {
            path: p.path.clone(),
            name: p.name.clone(),
            owner_app: p.owner_app.clone(),
            before: p.size_bytes,
            after: 0,
            kind: "removed",
        });
    }
    out.changes
        .sort_by_key(|c| std::cmp::Reverse(c.after.abs_diff(c.before)));
    // Ignore noise: a few MB of log growth is not worth a row.
    out.changes.retain(|c| c.after.abs_diff(c.before) >= 10 * 1024 * 1024);
    out.changes.truncate(40);
    out
}

pub(crate) fn app_key(a: &InstalledApp) -> String {
    a.name.trim().to_lowercase()
}

/// Adds `is_game` / `is_new` / `first_seen_at` to a freshly read app list.
fn annotate_apps(db: &db::Db, mut apps: Vec<InstalledApp>) -> Vec<InstalledApp> {
    let seen = db.seen_apps();
    let last: i64 = db
        .get_setting("appsSeenAt")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    for a in &mut apps {
        a.is_game = crate::gamedetect::is_game(a);
        match seen.get(&app_key(a)) {
            Some(&t) => {
                a.first_seen_at = if t > 0 { Some(t) } else { None };
                a.is_new = t > 0 && t == last;
            }
            // Installed after the last scan (but DFM has a baseline).
            None => a.is_new = !seen.is_empty(),
        }
    }
    apps
}

#[tauri::command]
pub async fn list_installed_apps(state: State<'_, AppState>) -> Result<Vec<InstalledApp>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        annotate_apps(&db, crate::registry_apps::list_installed_apps())
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn list_store_apps(state: State<AppState>) -> Vec<InstalledApp> {
    annotate_apps(&state.db, crate::registry_apps::list_store_apps())
}

/// Games known to Steam/Epic launchers - real names + install dirs,
/// used for ownership matching and the Games tab.
#[tauri::command(async)]
pub fn list_launcher_games(state: State<AppState>) -> Vec<InstalledApp> {
    let mut games = crate::registry_apps::list_launcher_games();
    // Steam's shared runtime package is not a game and cannot be
    // uninstalled on its own (the scanner still uses it for ownership).
    games.retain(|g| g.uninstall_command.as_deref() != Some("steam://uninstall/228980"));
    annotate_apps(&state.db, games)
}

/// Opens a folder in the OS file manager. Read-only operation.
#[tauri::command(async)]
pub fn open_path(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("path does not exist: {}", path));
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Community language packs live in `<data_dir>/langs/<id>.json`.
fn langs_dir(state: &State<AppState>) -> PathBuf {
    state.data_dir.join("langs")
}

/// Lists custom language packs dropped into the langs folder. The display
/// label comes from the file's optional "_label" key, else the file stem.
#[tauri::command(async)]
pub fn list_custom_languages(state: State<AppState>) -> Vec<CustomLang> {
    let dir = langs_dir(&state);
    let rd = match std::fs::read_dir(&dir) {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let id = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        if id.is_empty() || id.ends_with(".template") {
            continue;
        }
        let label = std::fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v["_label"].as_str().map(|s| s.to_string()))
            .unwrap_or_else(|| id.clone());
        out.push(CustomLang { id, label });
    }
    out
}

/// Loads one custom language pack. `id` is the file stem; path separators
/// and dots are rejected so the id can never escape the langs dir.
#[tauri::command(async)]
pub fn load_custom_language(
    state: State<AppState>,
    id: String,
) -> Option<std::collections::HashMap<String, String>> {
    // Dots are fine ("my.lang", "cheburek."); only path tricks are not.
    if id.trim_matches('.').is_empty() || id.contains(['/', '\\', ':']) || id.contains("..") {
        dlog!("WARN", "lang", "rejected language id {:?}", id);
        return None;
    }
    let p = langs_dir(&state).join(format!("{}.json", id));
    let s = std::fs::read_to_string(&p).ok()?;
    // Notepad may save with a BOM; serde_json rejects it.
    let s = s.trim_start_matches('\u{feff}');
    let v: serde_json::Map<String, serde_json::Value> = match serde_json::from_str(s) {
        Ok(v) => v,
        Err(e) => {
            dlog!("WARN", "lang", "{} is not valid JSON: {}", p.display(), e);
            return None;
        }
    };
    Some(
        v.into_iter()
            .filter(|(k, _)| !k.starts_with('_'))
            .filter_map(|(k, v)| v.as_str().map(|x| (k, x.to_string())))
            .collect(),
    )
}

/// Creates the langs folder, drops an English template file there, and
/// opens it in Explorer. This is how users contribute translations.
#[tauri::command(async)]
pub fn open_langs_folder(state: State<AppState>) -> Result<(), String> {
    let dir = langs_dir(&state);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // The template always matches this version's English texts (an old
    // template lacks every key added since).
    let tpl = dir.join("en.template.json");
    let cur = include_str!("../../src/locales/en.json");
    if std::fs::read_to_string(&tpl).map(|x| x != cur).unwrap_or(true) {
        std::fs::write(&tpl, cur).map_err(|e| e.to_string())?;
    }
    open_path(dir.to_string_lossy().to_string())
}

/// Private folders configured by the user (lowercase trimmed path -> mode).
fn private_map(db: &db::Db) -> std::collections::HashMap<String, String> {
    db.get_setting("privateFolders")
        .and_then(|v| serde_json::from_str::<Vec<serde_json::Value>>(&v).ok())
        .map(|list| {
            list.iter()
                .filter_map(|o| {
                    Some((
                        o["path"].as_str()?.trim_end_matches('\\').to_lowercase(),
                        o["mode"].as_str()?.to_string(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// All known installed applications: registry uninstall entries, Store
/// packages, launcher games, and user-registered custom/portable apps.
fn gather_apps(db: &db::Db) -> Vec<crate::types::InstalledApp> {
    let mut apps = registry_apps::list_installed_apps();
    apps.extend(registry_apps::list_store_apps());
    apps.extend(registry_apps::list_launcher_games());
    if let Some(v) = db.get_setting("customApps") {
        if let Ok(list) = serde_json::from_str::<Vec<serde_json::Value>>(&v) {
            for o in list {
                let loc = o["path"].as_str().map(|s| s.to_string());
                let name = o["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or_else(|| {
                        loc.as_deref().and_then(|l| {
                            l.trim_end_matches('\\')
                                .rsplit('\\')
                                .next()
                                .map(|s| s.to_string())
                        })
                    });
                // A library folder registered as a "game" ("C:\Games")
                // must not lend its generic name to every folder called
                // "Games" and everything below it.
                if name.as_deref().is_some_and(crate::discover::is_generic_name) {
                    continue;
                }
                if let (Some(name), Some(_)) = (name, &loc) {
                    apps.push(crate::types::InstalledApp {
                        name,
                        publisher: o["publisher"].as_str().map(|s| s.to_string()),
                        version: None,
                        install_location: loc,
                        uninstall_command: None,
                        estimated_size_bytes: None,
                        registry_key: None,
                        install_date: None,
                        kind: "desktop".to_string(),
                        note: None,
is_game: false, is_new: false, first_seen_at: None,
                    });
                }
            }
        }
    }
    apps
}

/// Extra data roots attached to user-registered custom apps:
/// `appdata_path` / `documents_path` -> app name. The scanner merges
/// these into the app-roots map so a registered portable app's data
/// folders are measured and attributed to it.
fn custom_aux_roots(db: &db::Db) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let Some(v) = db.get_setting("customApps") else {
        return out;
    };
    let Ok(list) = serde_json::from_str::<Vec<serde_json::Value>>(&v) else {
        return out;
    };
    for o in &list {
        let name = o["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                o["path"].as_str().and_then(|l| {
                    l.trim_end_matches('\\')
                        .rsplit('\\')
                        .next()
                        .map(|s| s.to_string())
                })
            });
        let Some(name) = name else { continue };
        for key in ["appdata_path", "documents_path"] {
            if let Some(p) = o[key].as_str().filter(|s| !s.is_empty()) {
                out.insert(
                    p.replace('/', "\\").trim_end_matches('\\').to_lowercase(),
                    name.clone(),
                );
            }
        }
    }
    out
}

/// Normalized lowercase install path -> app name, used by the scanner to
/// treat known app/game directories as single measured units.
fn app_root_map(apps: &[crate::types::InstalledApp]) -> std::collections::HashMap<String, String> {
    apps.iter()
        .filter_map(|a| {
            a.install_location.as_deref().map(|l| {
                (
                    l.replace('/', "\\").trim_end_matches('\\').to_lowercase(),
                    a.name.clone(),
                )
            })
        })
        .filter(|(p, _)| p.len() > 5)
        .collect()
}

/// On-demand TreeSize-style browse of one directory: its direct children
/// with recursive sizes, computed on a blocking worker. Refuses to open
/// private folders and never lists private children. Read-only.
#[tauri::command]
pub async fn list_dir_children(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<scanner::DirChild>, String> {
    let private = private_map(&state.db);
    let norm = path.trim_end_matches(['\\', '/']).to_lowercase();
    // The folder itself may be private (its contents stay hidden), or sit
    // inside a private folder.
    if private
        .keys()
        .any(|p| norm == *p || norm.starts_with(&format!("{}\\", p)))
    {
        return Err("private folder".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app2 = app.clone();
        let for_path = path.clone();
        scanner::list_children(std::path::Path::new(&path), &private, &move |p| {
            let _ = app2.emit(
                "dtree-progress",
                serde_json::json!({ "for": for_path, "path": p.to_string_lossy() }),
            );
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// Instant listing of a directory (names, file sizes; folders unmeasured
/// with size 0) so the tree shows structure before the slow measurement.
#[tauri::command]
pub async fn list_dir_quick(
    state: State<'_, AppState>,
    path: String,
    all: Option<bool>,
) -> Result<Vec<scanner::DirChild>, String> {
    // `all` (File Manager): also list private folders and links, marked,
    // instead of hiding them like the Directory Tree does.
    let all = all.unwrap_or(false);
    let private = private_map(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        let Ok(rd) = std::fs::read_dir(&path) else {
            return out;
        };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            let is_link = ft.is_symlink();
            if is_link && !all {
                continue;
            }
            let p = e.path();
            let priv_mode = private.get(&p.to_string_lossy().to_lowercase()).cloned();
            if priv_mode.is_some() && !all {
                continue;
            }
            // A link's own type says "symlink"; follow it to tell folder from file.
            let md = if is_link { std::fs::metadata(&p).ok() } else { e.metadata().ok() };
            let is_dir = if is_link { md.as_ref().map(|m| m.is_dir()).unwrap_or(true) } else { ft.is_dir() };
            let is_file = !is_dir && md.as_ref().map(|m| m.is_file()).unwrap_or(false);
            let modified = md
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            out.push(scanner::DirChild {
                name: e.file_name().to_string_lossy().to_string(),
                path: p.to_string_lossy().to_string(),
                is_dir,
                size_bytes: if is_file { md.map(|m| m.len()).unwrap_or(0) } else { 0 },
                file_count: if is_file { 1 } else { 0 },
                folder_count: 0,
                modified_at: modified,
                private: priv_mode,
                is_link,
            });
        }
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// Size of one folder (recursive), for the File Manager's "Measure".
/// Private sub-folders are skipped like everywhere else.
#[tauri::command]
pub async fn measure_folder(state: State<'_, AppState>, path: String) -> Result<scanner::DirChild, String> {
    let private = private_map(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let p = std::path::Path::new(&path);
        let kids = scanner::list_children(p, &private, &|_| {});
        let mut total = scanner::DirChild {
            name: p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
            path: path.clone(),
            is_dir: true,
            size_bytes: 0,
            file_count: 0,
            folder_count: 0,
            modified_at: 0,
            private: None,
            is_link: false,
        };
        for k in kids {
            total.size_bytes += k.size_bytes;
            total.file_count += k.file_count;
            total.folder_count += k.folder_count + u64::from(k.is_dir);
        }
        total
    })
    .await
    .map_err(|e| e.to_string())
}

/// Recursive size tree for the Directory Tree page's treemap: one walk
/// returns every descendant size, so block drilling needs no re-measure.
#[tauri::command]
pub async fn dir_tree(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<scanner::TreeNode, String> {
    let private = private_map(&state.db);
    let norm = path.trim_end_matches(['\\', '/']).to_lowercase();
    if private
        .keys()
        .any(|p| norm == *p || norm.starts_with(&format!("{}\\", p)))
    {
        return Err("private folder".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app2 = app.clone();
        let for_path = path.clone();
        Ok(scanner::measure_tree(
            std::path::Path::new(&path),
            &private,
            &move |p| {
                let _ = app2.emit(
                    "dtree-progress",
                    serde_json::json!({ "for": for_path, "path": p.to_string_lossy() }),
                );
            },
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Uninstall-registry entries whose install dir AND uninstaller are
/// gone - orphan leftovers offered for (future) cleanup. Read-only.
#[tauri::command]
pub async fn list_registry_orphans() -> Result<Vec<InstalledApp>, String> {
    tauri::async_runtime::spawn_blocking(crate::registry_apps::list_registry_orphans)
        .await
        .map_err(|e| e.to_string())
}

/// The interactive (console) user's profile path - NOT the elevated
/// admin account that USERPROFILE points to when run-as-admin. Asked
/// from WMI via PowerShell; falls back to the env profile.
#[tauri::command]
pub async fn get_primary_profile() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(crate::platform::windows::primary_profile)
        .await
        .map_err(|e| e.to_string())
}

/// Runs the app's own uninstaller - same "invoke vendor uninstall" step
/// Geek Uninstaller performs first.
/// `silent` (default on) uses the unattended form when the installer type
/// is known (QuietUninstallString, MSI /qn, Inno /VERYSILENT, NSIS /S), so
/// no vendor wizard needs clicking. Per-machine installs (HKLM entry) run
/// elevated - one UAC prompt - otherwise MSI/Inno fail on access rights.
/// Returns whether the silent form was used.
#[tauri::command]
pub async fn uninstall_app(
    uninstall_command: String,
    registry_key: Option<String>,
    silent: Option<bool>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        let raw = uninstall_command.trim().to_string();
        if raw.is_empty() {
            return Err("no uninstall command".to_string());
        }
        let key = registry_key.unwrap_or_default();
        let quiet = if key.is_empty() {
            None
        } else {
            crate::uninstall::quiet_uninstall_string(&key)
        };
        let elevate = platform::is_windows() && !key.to_uppercase().starts_with("HKCU");
        dlog!("INFO", "uninstall", "launch cmd={:?} quiet={:?} key={:?} silent={:?} elevate={}", raw, quiet, key, silent, elevate);
        let r = crate::uninstall::launch_uninstaller(&raw, quiet.as_deref(), silent.unwrap_or(true), elevate);
        dlog!(if r.is_ok() { "INFO" } else { "ERROR" }, "uninstall", "launch result {:?}", r);
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Configured move target root (Settings -> "Move target folder").
fn move_target(state: &State<AppState>) -> Result<PathBuf, String> {
    let t = state.db.get_setting("moveTarget").unwrap_or_default();
    let t = t.trim().trim_end_matches(['\\', '/']).to_string();
    if t.is_empty() {
        return Err("no_target: choose a move target folder first".to_string());
    }
    Ok(PathBuf::from(t))
}

fn profiles_and_primary() -> (Vec<PathBuf>, PathBuf) {
    (
        platform::windows::user_profiles(),
        PathBuf::from(platform::windows::primary_profile()),
    )
}

/// Dry run for the move dialog: where the folder would go, its size,
/// whether it is in use and which programs are running from it.
#[tauri::command]
pub async fn get_move_plan(
    state: State<'_, AppState>,
    path: String,
    install_location: Option<String>,
) -> Result<crate::mover::MovePlan, String> {
    let target = move_target(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let src = PathBuf::from(path.trim_end_matches(['\\', '/']));
        let (profiles, primary) = profiles_and_primary();
        crate::mover::plan(
            &src,
            &target,
            &profiles,
            &primary,
            install_location.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Moves a folder to the configured target drive (mirroring its
/// C:\ structure) and leaves a directory junction at the original path,
/// so programs keep reading and writing it as before. See `mover.rs`
/// for the rollback-safe order of operations.
#[tauri::command]
pub async fn move_folder_link(
    state: State<'_, AppState>,
    path: String,
    owner: Option<String>,
) -> Result<crate::mover::MovedItem, String> {
    let target = move_target(&state)?;
    let db = state.db.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        let src = PathBuf::from(path.trim_end_matches(['\\', '/']));
        let (profiles, primary) = profiles_and_primary();
        let dest = crate::mover::mirror_dest(&src, &target, &profiles, &primary);
        let (files, bytes, leftover) = crate::mover::move_with_junction(&src, &dest)?;
        let item = crate::mover::MovedItem {
            original: src.to_string_lossy().to_string(),
            target: dest.to_string_lossy().to_string(),
            size_bytes: bytes,
            file_count: files,
            moved_at: now_secs(),
            owner: owner.unwrap_or_default(),
            leftover,
            ok: true,
        };
        db.add_moved(
            &item.original,
            &item.target,
            item.size_bytes,
            item.file_count,
            item.moved_at,
            &item.owner,
            &item.leftover,
        );
        Ok::<_, String>(item)
    })
    .await
    .map_err(|e| e.to_string())??;
    refresh_manifest(&state);
    // Reflect the new state in the cached report.
    if let Some(r) = state.last.lock().as_mut() {
        for f in &mut r.folders {
            if f.path.eq_ignore_ascii_case(&res.original) {
                f.is_link = true;
            }
        }
    }
    Ok(res)
}

/// Everything DFM has moved, with a live health check of each junction.
#[tauri::command(async)]
pub fn list_moved_items(state: State<AppState>) -> Vec<crate::mover::MovedItem> {
    // Keep the on-drive manifest current (also backfills moves made
    // before the manifest existed).
    refresh_manifest(&state);
    state
        .db
        .list_moved()
        .into_iter()
        .map(
            |(original, target, size_bytes, file_count, moved_at, owner, leftover)| {
                let ok = crate::mover::is_link(Path::new(&original)) && Path::new(&target).is_dir();
                let leftover = if !leftover.is_empty() && Path::new(&leftover).exists() {
                    leftover
                } else {
                    String::new()
                };
                crate::mover::MovedItem {
                    original,
                    target,
                    size_bytes,
                    file_count,
                    moved_at,
                    owner,
                    leftover,
                    ok,
                }
            },
        )
        .collect()
}

/// Moves a previously moved folder back to C: and removes the junction.
#[tauri::command]
pub async fn restore_moved_item(
    state: State<'_, AppState>,
    original: String,
) -> Result<(), String> {
    let target = state
        .db
        .list_moved()
        .into_iter()
        .find(|m| m.0.eq_ignore_ascii_case(&original))
        .map(|m| m.1)
        .or_else(|| {
            std::fs::read_link(&original)
                .ok()
                .map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
        })
        .ok_or("this folder was not moved by DFM")?;
    let orig = original.clone();
    let target_for_manifest = target.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        crate::mover::restore(Path::new(&orig), Path::new(&target))
    })
    .await
    .map_err(|e| e.to_string())??;
    state.db.remove_moved(&original);
    if let Ok(root) = move_target(&state) {
        crate::relink::forget_in_manifest(&root, &target_for_manifest);
    }
    if let Some(r) = state.last.lock().as_mut() {
        for f in &mut r.folders {
            if f.path.eq_ignore_ascii_case(&original) {
                f.is_link = false;
            }
        }
    }
    Ok(())
}

/// Forgets a moved-item record whose junction is gone (manual cleanup).
#[tauri::command(async)]
pub fn forget_moved_item(state: State<AppState>, original: String) {
    state.db.remove_moved(&original);
}

#[derive(serde::Serialize)]
pub struct ExeIdentity {
    pub product_name: String,
    pub publisher: String,
    pub folder: String,
}

/// Reads ProductName/CompanyName from an .exe the user picked, so a
/// folder can be attributed to it manually.
#[tauri::command(async)]
pub fn identify_exe(path: String) -> Result<ExeIdentity, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err("file not found".to_string());
    }
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let (product, company) = identify::version_info(&p).unwrap_or_default();
    Ok(ExeIdentity {
        product_name: if product.trim().is_empty() {
            stem
        } else {
            product
        },
        publisher: company,
        folder: p
            .parent()
            .map(|d| d.to_string_lossy().to_string())
            .unwrap_or_default(),
    })
}

/// Built-in publisher database for the Settings list.
#[tauri::command(async)]
pub fn list_builtin_publishers() -> Vec<(String, Vec<String>)> {
    crate::publishers::builtin_list()
}

#[derive(serde::Serialize)]
pub struct CommunityInfo {
    pub builtin_count: usize,
    pub downloaded_count: usize,
    pub downloaded_at: i64,
    pub downloaded_version: String,
    /// Publishers downloaded from GitHub (rules/publishers.txt).
    pub publishers_count: usize,
}

/// Publisher additions: the GitHub list first, then the user's own
/// lines - a user entry with the same name wins (it comes later).
fn publisher_text(db: &db::Db) -> String {
    format!(
        "{}\n{}",
        db.get_setting("communityPublishers").unwrap_or_default(),
        db.get_setting("publisherDb").unwrap_or_default()
    )
}

/// Stores the downloaded publisher list (`Name = alias, alias` lines).
#[tauri::command(async)]
pub fn set_community_publishers(state: State<AppState>, text: String) -> Result<usize, String> {
    if text.len() > 512 * 1024 {
        return Err("publisher list too large".into());
    }
    let n = crate::publishers::parse_custom(&text).len();
    state.db.set_setting("communityPublishers", &text);
    dlog!("INFO", "community", "publishers downloaded: {}", n);
    Ok(n)
}

/// The downloaded publisher list, shown in Settings next to the user's.
#[tauri::command(async)]
pub fn community_publishers(state: State<AppState>) -> Vec<(String, Vec<String>)> {
    crate::publishers::parse_custom(&state.db.get_setting("communityPublishers").unwrap_or_default())
}

/// Saves a language pack downloaded from GitHub into the langs folder.
/// Files the user made themselves (no `"_source": "github"` marker) are
/// never overwritten. Returns true when the file was written.
#[tauri::command(async)]
pub fn save_community_language(state: State<AppState>, id: String, json: String) -> Result<bool, String> {
    let ok_id = (2..=16).contains(&id.len())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !ok_id {
        return Err(format!("bad language id {:?}", id));
    }
    let mut map: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(json.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
    if map.values().any(|v| !v.is_string()) || map.len() > 5000 {
        return Err("language pack must be a flat object of strings".into());
    }
    let dir = langs_dir(&state);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.json", id));
    if let Ok(old) = std::fs::read_to_string(&path) {
        let ours = serde_json::from_str::<serde_json::Value>(old.trim_start_matches('\u{feff}'))
            .ok()
            .and_then(|v| v["_source"].as_str().map(|s| s == "github"))
            .unwrap_or(false);
        if !ours {
            dlog!("INFO", "community", "language {} kept (user file)", id);
            return Ok(false);
        }
    }
    map.insert("_source".into(), serde_json::Value::String("github".into()));
    let text = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Stores a freshly downloaded community rules file (validated first).
#[tauri::command(async)]
pub fn set_community_rules(state: State<AppState>, json: String) -> Result<usize, String> {
    let f = crate::community::parse(&json)?;
    state.db.set_setting("communityRules", &json);
    state
        .db
        .set_setting("communityRulesAt", &now_secs().to_string());
    // Re-apply to the cached report right away.
    let rules = crate::community::effective_rules(Some(&json));
    if let Some(r) = state.last.lock().as_mut() {
        crate::community::apply(r, &rules);
        scanner::attribute_system_and_parents(r);
    }
    Ok(f.rules.len())
}

#[tauri::command(async)]
pub fn community_rules_info(state: State<AppState>) -> CommunityInfo {
    let builtin = crate::community::parse(crate::community::BUILTIN)
        .map(|f| f.rules.len())
        .unwrap_or(0);
    let dl = state
        .db
        .get_setting("communityRules")
        .and_then(|j| crate::community::parse(&j).ok());
    CommunityInfo {
        builtin_count: builtin,
        downloaded_count: dl.as_ref().map(|f| f.rules.len()).unwrap_or(0),
        downloaded_at: state
            .db
            .get_setting("communityRulesAt")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0),
        downloaded_version: dl.and_then(|f| f.updated).unwrap_or_default(),
        publishers_count: crate::publishers::parse_custom(
            &state.db.get_setting("communityPublishers").unwrap_or_default(),
        )
        .len(),
    }
}

/// Geek-Uninstaller-style relation probing for one app: data-zone
/// folders, registry keys and Inno uninstall-log paths that belong to
/// it. Read-only - analysis and future cleanup only.
#[tauri::command]
pub async fn get_app_relations(
    app: crate::types::InstalledApp,
) -> Result<Vec<crate::related::AppRelation>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::related::app_relations(&app))
        .await
        .map_err(|e| e.to_string())
}

/// Shows (or focuses) the Treemap pop-out window. The window itself is
/// declared in tauri.conf.json and created hidden at startup - runtime
/// WebviewWindow creation produced a dead, unclosable white window on
/// this machine, so we only ever show/hide the prebuilt one.
#[tauri::command(async)]
pub fn open_treemap_window(app: AppHandle) -> Result<(), String> {
    let w = app
        .get_webview_window("treemap")
        .ok_or_else(|| "treemap window missing".to_string())?;
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    Ok(())
}

/// Whether the Treemap pop-out window is currently visible.
#[tauri::command(async)]
pub fn treemap_window_exists(app: AppHandle) -> bool {
    app.get_webview_window("treemap")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

/// Hides the pop-out Treemap window (same as pressing its X - it stays
/// alive in the background so re-opening is instant).
#[tauri::command(async)]
pub fn close_treemap_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("treemap") {
        let _ = w.hide();
        // hide() does not fire CloseRequested, so notify the main
        // window ourselves - it restores the inline panel.
        let _ = app.emit("treemap-closed", ());
    }
}

/// Opens an external http(s) URL in the default browser.
#[tauri::command(async)]
pub fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) URLs allowed".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Writes a scan report to a user-chosen file. Only file write the app
/// performs outside its own app-data database, and only on explicit request.
#[tauri::command(async)]
pub fn export_report(state: State<AppState>, format: String, path: String) -> Result<(), String> {
    let report = last_report(&state).ok_or_else(|| "no scan results to export".to_string())?;
    let content = match format.as_str() {
        "txt" => crate::export::report_to_txt(&report),
        "json" => crate::export::report_to_json(&report),
        other => return Err(format!("unsupported format: {}", other)),
    };
    std::fs::write(&path, content).map_err(|e| format!("write failed: {}", e))
}

#[tauri::command(async)]
pub fn get_setting(state: State<AppState>, key: String) -> Option<String> {
    state.db.get_setting(&key)
}

#[tauri::command(async)]
pub fn set_setting(state: State<AppState>, key: String, value: String) {
    state.db.set_setting(&key, &value);
}

#[tauri::command(async)]
pub fn get_column_prefs(state: State<AppState>, table_id: String) -> Vec<ColumnPref> {
    state.db.column_prefs(&table_id)
}

#[tauri::command(async)]
pub fn set_column_pref(
    state: State<AppState>,
    table_id: String,
    column_id: String,
    width: Option<i64>,
    visible: Option<bool>,
    order_index: Option<i64>,
) {
    state
        .db
        .set_column_pref(&table_id, &column_id, width, visible, order_index);
}

#[tauri::command(async)]
pub fn reset_column_prefs(state: State<AppState>, table_id: Option<String>) {
    if let Some(id) = table_id {
        state.db.reset_column_prefs(&id);
    } else {
        state.db.reset_all_column_prefs();
    }
}

#[tauri::command(async)]
pub fn set_ignored(state: State<AppState>, path: String, ignored: bool) {
    state.db.set_ignored(&path, ignored);
    let ignored_set = state.db.ignored_paths();
    let mut last = state.last.lock();
    if let Some(r) = last.as_mut() {
        for f in &mut r.folders {
            f.is_ignored = ignored_set.contains(&f.path);
        }
    }
}

#[tauri::command(async)]
pub fn set_user_label(state: State<AppState>, path: String, label: String) {
    state.db.set_user_label(&path, &label);
}

#[tauri::command(async)]
pub fn set_folder_override(
    state: State<AppState>,
    path: String,
    owner: String,
    category: String,
    note: String,
) {
    state.db.set_user_override(&path, &owner, &category, &note);
}

#[tauri::command(async)]
pub fn remove_folder_override(state: State<AppState>, path: String) {
    state.db.remove_user_override(&path);
}

/// Cached online-lookup results (placeholder pipeline - the online
/// provider itself stays disabled; the cache schema is ready).
#[derive(serde::Serialize)]
pub struct LookupHit {
    name: String,
    detected_type: String,
    confidence: u8,
}

#[tauri::command(async)]
pub fn get_lookup_result(state: State<AppState>, query: String) -> Option<LookupHit> {
    state
        .db
        .get_lookup(&query)
        .map(|(name, detected_type, confidence)| LookupHit {
            name,
            detected_type,
            confidence,
        })
}

/// Offline identification of portable/unregistered folders: reads exe
/// VERSIONINFO, Steam manifests and package.json/uproject files. Runs in a
/// blocking worker so the UI stays responsive; no network access.
#[tauri::command]
pub async fn identify_folders(paths: Vec<String>) -> Vec<identify::FolderIdentity> {
    tauri::async_runtime::spawn_blocking(move || identify::identify_folders(&paths))
        .await
        .unwrap_or_default()
}

#[tauri::command(async)]
pub fn save_lookup_result(
    state: State<AppState>,
    query: String,
    name: String,
    detected_type: String,
    publisher: String,
    confidence: u8,
    source: String,
) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    state.db.save_lookup(
        &query,
        &name,
        &detected_type,
        &publisher,
        confidence,
        &source,
        now,
    );
}

// ------------------------------------------------------------------
// Uninstall + leftovers

/// Is the app still installed? Used while the vendor uninstaller runs:
/// gone from the registry (or its install dir vanished for launcher games).
#[tauri::command]
pub async fn is_app_installed(app: InstalledApp) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(k) = app.registry_key.as_deref() {
            return registry_apps::list_installed_apps()
                .iter()
                .any(|a| a.registry_key.as_deref() == Some(k));
        }
        app.install_location
            .as_deref()
            .map(|l| Path::new(l).is_dir())
            .unwrap_or(false)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Folders + registry keys the app left behind (read-only probe).
#[tauri::command]
pub async fn get_leftovers(app: InstalledApp) -> Result<Vec<crate::uninstall::Leftover>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::uninstall::leftovers(&app))
        .await
        .map_err(|e| e.to_string())
}

/// Deletes `delete` (folders -> Recycle Bin, registry -> .reg backup
/// first) and moves `keep` to `<keep_root>\<App name>` with an info file.
#[tauri::command]
pub async fn cleanup_leftovers(
    state: State<'_, AppState>,
    app: InstalledApp,
    delete: Vec<crate::uninstall::Leftover>,
    keep: Vec<crate::uninstall::Leftover>,
    keep_root: Option<String>,
) -> Result<crate::uninstall::CleanupReport, String> {
    let backup = state.data_dir.join("registry-backups");
    let rep = tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        crate::uninstall::apply(
            &app,
            &delete,
            &keep,
            keep_root.as_deref().map(Path::new),
            &backup,
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    // Deleted/kept folders disappear from the cached report.
    if let Some(r) = state.last.lock().as_mut() {
        let gone: Vec<String> = rep
            .deleted
            .iter()
            .chain(rep.kept.iter())
            .map(|p| p.to_lowercase())
            .collect();
        for f in &mut r.folders {
            let l = f.path.to_lowercase();
            if gone.iter().any(|g| l == *g || l.starts_with(&format!("{}\\", g))) {
                f.exists = false;
            }
        }
    }
    Ok(rep)
}

// ------------------------------------------------------------------
// Re-link after Windows reinstall

fn refresh_manifest(state: &State<AppState>) {
    let Ok(root) = move_target(state) else {
        return;
    };
    let items = list_moved_items_inner(&state.db);
    crate::relink::write_manifest(&root, &items, Path::new(&platform::windows::primary_profile()));
}

fn list_moved_items_inner(db: &db::Db) -> Vec<crate::mover::MovedItem> {
    db.list_moved()
        .into_iter()
        .map(
            |(original, target, size_bytes, file_count, moved_at, owner, leftover)| {
                let ok = crate::mover::is_link(Path::new(&original)) && Path::new(&target).is_dir();
                crate::mover::MovedItem {
                    original,
                    target,
                    size_bytes,
                    file_count,
                    moved_at,
                    owner,
                    leftover,
                    ok,
                }
            },
        )
        .collect()
}

/// Reads `DataFilesMagic-links.json` from `root` (default: the move
/// target) and reports which junctions can be re-created.
#[tauri::command]
pub async fn scan_relink(
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Vec<crate::relink::RelinkItem>, String> {
    let root = match root.filter(|r| !r.trim().is_empty()) {
        Some(r) => PathBuf::from(r.trim_end_matches(['\\', '/'])),
        None => move_target(&state)?,
    };
    tauri::async_runtime::spawn_blocking(move || {
        crate::relink::scan(&root, Path::new(&platform::windows::primary_profile()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
pub struct RelinkResult {
    pub original: String,
    pub ok: bool,
    pub message: String,
}

/// Re-creates junctions `original -> target` and records them as moved
/// items again. `replace_existing` renames fresh data aside (never deletes).
#[tauri::command]
pub async fn relink_items(
    state: State<'_, AppState>,
    items: Vec<crate::relink::RelinkItem>,
    replace_existing: bool,
) -> Result<Vec<RelinkResult>, String> {
    let db = state.db.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let _busy = crate::selfupdate::busy();
        items
            .into_iter()
            .map(|it| {
                let r = crate::relink::relink_one(
                    Path::new(&it.original),
                    Path::new(&it.target),
                    replace_existing,
                );
                if r.is_ok() {
                    db.add_moved(
                        &it.original,
                        &it.target,
                        it.size_bytes,
                        it.file_count,
                        if it.moved_at > 0 { it.moved_at } else { now_secs() },
                        &it.owner,
                        "",
                    );
                }
                match r {
                    Ok(m) => RelinkResult { original: it.original, ok: true, message: m },
                    Err(e) => RelinkResult { original: it.original, ok: false, message: e },
                }
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| e.to_string())?;
    refresh_manifest(&state);
    Ok(res)
}

// ------------------------------------------------------------------
// Portable discovery + online identification

#[tauri::command]
pub async fn discover_portables(
    state: State<'_, AppState>,
) -> Result<Vec<crate::discover::PortableFound>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !platform::is_windows() {
            return Vec::new();
        }
        let apps = gather_apps(&db);
        let extra: Vec<String> = db
            .get_setting("portableRoots")
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default();
        crate::discover::discover(&apps, &extra)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Identifies names via Steam/Wikipedia search (only the cleaned name is
/// sent). Disabled when the `onlineLookup` setting is "0".
#[tauri::command]
pub async fn online_identify(
    state: State<'_, AppState>,
    names: Vec<String>,
) -> Result<Vec<crate::discover::OnlineHit>, String> {
    if matches!(state.db.get_setting("onlineLookup").as_deref(), Some("0") | Some("false")) {
        return Ok(Vec::new());
    }
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || crate::discover::lookup(&db, &names))
        .await
        .map_err(|e| e.to_string())
}

/// Sizes of program/game folders for Apps & Games (registry sizes are
/// often missing). Results are cached for 7 days; folders are measured in
/// parallel without following links. Drive roots and private folders are
/// never measured.
#[tauri::command]
pub async fn folder_sizes(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<std::collections::HashMap<String, u64>, String> {
    let db = state.db.clone();
    let private = private_map(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        const WEEK: i64 = 7 * 86_400;
        let now = chrono::Utc::now().timestamp();
        let mut out = std::collections::HashMap::new();
        let mut todo: Vec<String> = Vec::new();
        for p in paths {
            let key = p.trim_end_matches(['\\', '/']).to_lowercase();
            if key.len() <= 3 || private.keys().any(|k| key == *k || key.starts_with(&format!("{}\\", k))) {
                continue;
            }
            let cached = db.get_setting(&format!("sz:{}", key)).and_then(|v| {
                let (b, t) = v.split_once(',')?;
                Some((b.parse::<u64>().ok()?, t.parse::<i64>().ok()?))
            });
            match cached {
                Some((b, t)) if now - t < WEEK => {
                    out.insert(p, b);
                }
                _ => todo.push(p),
            }
        }
        let todo = std::sync::Mutex::new(todo);
        let done = std::sync::Mutex::new(Vec::<(String, u64)>::new());
        std::thread::scope(|s| {
            for _ in 0..6 {
                s.spawn(|| loop {
                    let Some(p) = todo.lock().unwrap().pop() else { break };
                    let path = std::path::Path::new(&p);
                    if !path.is_dir() {
                        continue;
                    }
                    let (_, bytes, _) = crate::mover::tree_stats(path);
                    done.lock().unwrap().push((p, bytes));
                });
            }
        });
        for (p, b) in done.into_inner().unwrap() {
            let key = p.trim_end_matches(['\\', '/']).to_lowercase();
            db.set_setting(&format!("sz:{}", key), &format!("{},{}", b, now));
            out.insert(p, b);
        }
        dlog!("INFO", "sizes", "folder_sizes -> {} values", out.len());
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod create_folder_tests {
    use super::create_folder;

    #[test]
    fn creates_only_valid_new_folders() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().to_string_lossy().to_string();
        let made = create_folder(parent.clone(), "New games".into()).unwrap();
        assert!(std::path::Path::new(&made).is_dir());
        assert_eq!(create_folder(parent.clone(), "New games".into()).unwrap_err(), "exists");
        for bad in ["", "..", "a/b", "a\\b", "x:y", "what?", "CON", "nul.txt"] {
            assert_eq!(create_folder(parent.clone(), bad.into()).unwrap_err(), "bad_name", "{bad}");
        }
        assert_eq!(
            create_folder(dir.path().join("missing").to_string_lossy().to_string(), "x".into()).unwrap_err(),
            "parent_missing"
        );
        assert_eq!(create_folder(r"C:\Windows".into(), "dfm_test".into()).unwrap_err(), "protected");
    }
}
