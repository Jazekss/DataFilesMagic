use crate::db;
use crate::platform;
use crate::registry_apps;
use crate::scanner;
use crate::state::AppState;
use crate::types::{
    ColumnPref, DashboardData, DriveInfo, InstalledApp, PlatformInfo, ScanProgress, ScanReport,
};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn get_platform_info() -> PlatformInfo {
    PlatformInfo {
        mode: platform::mode().to_string(),
        is_windows: platform::is_windows(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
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

#[tauri::command]
pub fn get_default_targets() -> Vec<String> {
    platform::default_scan_targets()
}

#[tauri::command]
pub fn get_appdata_roots() -> Vec<String> {
    if platform::is_windows() {
        platform::windows::appdata_roots()
    } else {
        platform::mock::appdata_roots()
    }
}

#[tauri::command]
pub fn start_scan(
    app: AppHandle,
    state: State<AppState>,
    targets: Vec<String>,
) -> Result<String, String> {
    if targets.is_empty() {
        return Err("no scan targets".to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);

    let scan_id = format!(
        "scan-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );

    let cancel = Arc::clone(&state.cancel);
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
            });
            r
        } else {
            // Private folders configured by the user (path -> mode:
            // ignore / noscan / count).
            let private: std::collections::HashMap<String, String> = db
                .get_setting("privateFolders")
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
                .unwrap_or_default();
            scanner::run_scan(&targets, &private, &cancel, &mut emit)
        };
        report.scan_id = sid.clone();

        // Post-scan: attribute folders to installed applications
        // (read-only registry + Store inventory, name/path matching,
        // portable/game marker files). Manually added apps/games count
        // as installed apps for ownership purposes.
        if !use_mock && platform::is_windows() {
            let mut apps = registry_apps::list_installed_apps();
            apps.extend(registry_apps::list_store_apps());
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
                            });
                        }
                    }
                }
            }
            scanner::enrich_owners(&mut report, &apps);
        }

        // Mark entries that were not in the previous report as new.
        if let Some(prev) = db.load_last_report() {
            let known: std::collections::HashSet<String> =
                prev.folders.iter().map(|f| f.path.to_lowercase()).collect();
            let now = report.finished_at;
            for f in &mut report.folders {
                f.first_seen_at = if known.contains(&f.path.to_lowercase()) {
                    prev.folders
                        .iter()
                        .find(|p| p.path.to_lowercase() == f.path.to_lowercase())
                        .and_then(|p| p.first_seen_at)
                } else {
                    Some(now)
                };
            }
        } else {
            for f in &mut report.folders {
                if f.first_seen_at.is_none() {
                    f.first_seen_at = Some(report.finished_at);
                }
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
        });
        *last.lock() = Some(report);
    });

    Ok(scan_id)
}

#[tauri::command]
pub fn cancel_scan(state: State<AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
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

/// Manual owner/category/note labels outrank every automatic signal.
fn apply_user_overrides(report: &mut ScanReport, db: &db::Db) {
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
                "ignore" => f.is_ignored = true,
                _ => {}
            }
            if !note.is_empty() {
                f.note = Some(note.clone());
            }
        }
    }
}

#[tauri::command]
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

#[tauri::command]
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
                    data.green_bytes += f.size_bytes;
                    data.green_count += 1;
                }
                "red" => {
                    data.red_bytes += f.size_bytes;
                    data.red_count += 1;
                }
                _ => {
                    data.yellow_bytes += f.size_bytes;
                    data.yellow_count += 1;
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

#[tauri::command]
pub fn list_installed_apps() -> Vec<InstalledApp> {
    crate::registry_apps::list_installed_apps()
}

#[tauri::command]
pub fn list_store_apps() -> Vec<InstalledApp> {
    crate::registry_apps::list_store_apps()
}

/// Opens a folder in the OS file manager. Read-only operation.
#[tauri::command]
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

/// Opens an external http(s) URL in the default browser.
#[tauri::command]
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
#[tauri::command]
pub fn export_report(state: State<AppState>, format: String, path: String) -> Result<(), String> {
    let report = last_report(&state).ok_or_else(|| "no scan results to export".to_string())?;
    let content = match format.as_str() {
        "txt" => crate::export::report_to_txt(&report),
        "json" => crate::export::report_to_json(&report),
        other => return Err(format!("unsupported format: {}", other)),
    };
    std::fs::write(&path, content).map_err(|e| format!("write failed: {}", e))
}

#[tauri::command]
pub fn get_setting(state: State<AppState>, key: String) -> Option<String> {
    state.db.get_setting(&key)
}

#[tauri::command]
pub fn set_setting(state: State<AppState>, key: String, value: String) {
    state.db.set_setting(&key, &value);
}

#[tauri::command]
pub fn get_column_prefs(state: State<AppState>, table_id: String) -> Vec<ColumnPref> {
    state.db.column_prefs(&table_id)
}

#[tauri::command]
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

#[tauri::command]
pub fn reset_column_prefs(state: State<AppState>, table_id: Option<String>) {
    if let Some(id) = table_id {
        state.db.reset_column_prefs(&id);
    } else {
        state.db.reset_all_column_prefs();
    }
}

#[tauri::command]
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

#[tauri::command]
pub fn set_user_label(state: State<AppState>, path: String, label: String) {
    state.db.set_user_label(&path, &label);
}

#[tauri::command]
pub fn set_folder_override(
    state: State<AppState>,
    path: String,
    owner: String,
    category: String,
    note: String,
) {
    state.db.set_user_override(&path, &owner, &category, &note);
}

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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
