pub mod classifier;
mod commands;
pub mod db;
mod drives;
pub mod export;
pub mod platform;
mod registry_apps;
pub mod scanner;
mod state;
pub mod types;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."));
            std::fs::create_dir_all(&dir).ok();
            let db_path = dir.join("datafiles_magic.db");
            let db = db::Db::open(&db_path)
                .unwrap_or_else(|_| db::Db::open_in_memory().expect("in-memory db"));
            app.manage(AppState::new(db));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
            commands::get_drives,
            commands::get_default_targets,
            commands::get_appdata_roots,
            commands::start_scan,
            commands::cancel_scan,
            commands::get_scan_status,
            commands::get_last_report,
            commands::get_dashboard,
            commands::list_installed_apps,
            commands::list_store_apps,
            commands::open_path,
            commands::open_external,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
