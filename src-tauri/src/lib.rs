pub mod classifier;
#[macro_use]
pub mod devlog;
pub mod admin;
mod commands;
pub mod community;
pub mod db;
mod discover;
mod drives;
mod gamedetect;
mod icons;
pub mod export;
mod identify;
pub mod mover;
mod publishers;
pub mod platform;
mod registry_apps;
mod related;
mod relink;
pub mod selfupdate;
pub mod scanner;
mod state;
mod uninstall;
pub mod types;

use state::AppState;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Separate WebView2 profile per privilege level (and for dev builds).
///
/// An administrator and a normal instance of the app must never share one
/// WebView2 user-data folder: they would share one browser process across
/// integrity levels, which WebView2 does not support - Windows then blocks
/// keyboard input and popup painting (text fields ignore typing, dropdowns
/// stay invisible). This happens e.g. right after "Run as administrator",
/// or when the dev build runs next to the installed app. App settings live
/// in the SQLite database, so nothing is lost by splitting the profile.
fn isolate_webview_profile(identifier: &str) {
    #[cfg(windows)]
    {
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
            return; // set explicitly (e.g. for debugging)
        }
        let Some(local) = std::env::var_os("LOCALAPPDATA") else { return };
        let mut name = String::from("EBWebView");
        if cfg!(debug_assertions) {
            name.push_str("-dev");
        }
        if admin::is_elevated() {
            name.push_str("-admin");
        }
        let dir = std::path::PathBuf::from(local)
            .join(identifier)
            .join(name);
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir);
    }
}

pub fn run() {
    let context = tauri::generate_context!();
    isolate_webview_profile(&context.config().identifier);
    tauri::Builder::default()
        .manage(selfupdate::UpdateState::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."));
            // Prefer a "data" folder next to the executable (portable-style
            // install on any drive); fall back to the OS app-data dir when
            // the install dir is not writable (e.g. Program Files).
            let exe_data = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("data")));
            let writable = |d: &std::path::Path| {
                let probe = d.join(".write-test");
                std::fs::create_dir_all(d).is_ok()
                    && std::fs::write(&probe, b"").is_ok()
                    && std::fs::remove_file(&probe).is_ok()
            };
            let dir = exe_data.filter(|d| writable(d)).unwrap_or_else(|| {
                std::fs::create_dir_all(&app_data).ok();
                app_data.clone()
            });
            let db_path = dir.join("datafiles_magic.db");
            // Migrate an existing database from the old app-data location.
            let legacy = app_data.join("datafiles_magic.db");
            if !db_path.exists() && legacy.exists() {
                std::fs::copy(&legacy, &db_path).ok();
            }
            let db = db::Db::open(&db_path)
                .unwrap_or_else(|_| db::Db::open_in_memory().expect("in-memory db"));
            let log_on = !matches!(db.get_setting("devLog").as_deref(), Some("0") | Some("false"));
            devlog::init(&dir, log_on);
            // "Always run as administrator": hand over to an elevated copy.
            if admin::auto_elevate(&db) {
                std::process::exit(0);
            }
            app.manage(AppState::new(db, dir));

            // The treemap pop-out is created hidden at startup (from
            // tauri.conf.json) so its webview is always healthy; closing
            // it hides instead of destroying, letting it be re-shown.
            if let Some(w) = app.get_webview_window("treemap") {
                let w2 = w.clone();
                let handle = app.handle().clone();
                w.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        api.prevent_close();
                        let _ = w2.hide();
                        let h = handle.clone();
                        std::thread::spawn(move || {
                            let _ = h.emit("treemap-closed", ());
                        });
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
            commands::get_drives,
            commands::get_default_targets,
            commands::get_scan_targets,
            commands::get_appdata_roots,
            commands::start_scan,
            commands::cancel_scan,
            commands::pause_scan,
            commands::resume_scan,
            commands::get_scan_status,
            commands::get_last_report,
            commands::get_dashboard,
            commands::scan_changes,
            commands::app_icons,
            commands::file_icons,
            commands::create_folder,
            commands::measure_folder,
            commands::reveal_in_explorer,
            commands::list_installed_apps,
            commands::get_app_relations,
            commands::list_registry_orphans,
            commands::get_primary_profile,
            commands::uninstall_app,
            commands::move_folder_link,
            commands::get_move_plan,
            commands::list_moved_items,
            commands::restore_moved_item,
            commands::forget_moved_item,
            commands::identify_exe,
            commands::set_community_rules,
            commands::community_rules_info,
            commands::list_builtin_publishers,
            commands::set_community_publishers,
            commands::community_publishers,
            commands::save_community_language,
            commands::list_store_apps,
            commands::list_launcher_games,
            commands::open_path,
            commands::open_external,
            commands::list_dir_children,
            commands::list_dir_quick,
            commands::dir_tree,
            commands::open_treemap_window,
            commands::treemap_window_exists,
            commands::close_treemap_window,
            commands::list_custom_languages,
            commands::load_custom_language,
            commands::open_langs_folder,
            commands::export_report,
            commands::get_setting,
            commands::set_setting,
            commands::get_column_prefs,
            commands::set_column_pref,
            commands::reset_column_prefs,
            commands::set_ignored,
            commands::set_user_label,
            commands::set_folder_override,
            commands::remove_folder_override,
            commands::get_lookup_result,
            commands::save_lookup_result,
            commands::identify_folders,
            commands::is_app_installed,
            commands::get_leftovers,
            commands::cleanup_leftovers,
            commands::scan_relink,
            commands::relink_items,
            commands::discover_portables,
            commands::clear_sys_size_cache,
            commands::empty_green_folders,
            commands::dev_log,
            commands::dev_log_info,
            commands::set_dev_log,
            commands::open_log_folder,
            commands::folder_sizes,
            selfupdate::update_download,
            selfupdate::update_install,
            selfupdate::update_on_close,
            admin::is_admin,
            admin::restart_as_admin,
            admin::open_registry_key,
            admin::open_web_search,
            commands::online_identify,
        ])
        .build(context)
        .expect("error while running tauri application")
        .run(|app, event| {
            // Handled here, not on the window: the window can be closed
            // before a handler registered in setup() would exist.
            if let tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } = event {
                if label == "main" {
                    selfupdate::finish_and_exit(app.clone());
                }
            }
        });
}
