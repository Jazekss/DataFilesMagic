//! Administrator mode, Registry Editor jump and the in-app web search window.

use std::process::Command;
use std::sync::OnceLock;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// True when this process runs with administrator rights (elevated token).
pub fn is_elevated() -> bool {
    static CACHE: OnceLock<bool> = OnceLock::new();
    *CACHE.get_or_init(|| {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
            use windows_sys::Win32::Security::{
                GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
            };
            use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return false;
            }
            let mut info = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut len = 0u32;
            let ok = GetTokenInformation(
                token,
                TokenElevation,
                &mut info as *mut TOKEN_ELEVATION as *mut _,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut len,
            );
            CloseHandle(token);
            ok != 0 && info.TokenIsElevated != 0
        }
        #[cfg(not(windows))]
        {
            false
        }
    })
}

#[tauri::command(async)]
pub fn is_admin() -> bool {
    is_elevated()
}

/// Starts an elevated copy of this exe (UAC prompt). Ok = it was started.
pub fn launch_elevated_copy() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let script = format!(
        "$ErrorActionPreference='Stop'; try {{ Start-Process -FilePath '{}' -Verb RunAs; exit 0 }} catch {{ exit 5 }}",
        exe.display().to_string().replace('\'', "''")
    );
    dlog!("INFO", "admin", "start elevated copy: {}", exe.display());
    let out = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ]))
    .output()
    .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        dlog!("WARN", "admin", "elevation refused");
        Err("administrator permission was not granted".into())
    }
}

/// Starts a new elevated copy of the app and closes this one.
/// Returns Err when the prompt was refused - the current window stays.
#[tauri::command(async)]
pub fn restart_as_admin(app: AppHandle) -> Result<(), String> {
    if is_elevated() {
        return Ok(());
    }
    // `tauri dev` stops the dev server when this process exits, so the
    // elevated copy would open a blank window.
    if cfg!(debug_assertions) {
        return Err("dev_build".into());
    }
    launch_elevated_copy()?;
    app.exit(0);
    Ok(())
}

/// Setting "Always run as administrator": called at startup. Returns true
/// when an elevated copy was started (this process should quit).
pub fn auto_elevate(db: &crate::db::Db) -> bool {
    if cfg!(debug_assertions) || is_elevated() || db.get_setting("alwaysAdmin").as_deref() != Some("1") {
        return false;
    }
    launch_elevated_copy().is_ok()
}

/// "HKLM\SOFTWARE\..." -> "Computer\HKEY_LOCAL_MACHINE\SOFTWARE\..." (regedit form).
pub fn regedit_path(key: &str) -> String {
    let (hive, rest) = key.split_once('\\').unwrap_or((key, ""));
    let full = match hive.to_uppercase().as_str() {
        "HKLM" => "HKEY_LOCAL_MACHINE",
        "HKCU" => "HKEY_CURRENT_USER",
        "HKCR" => "HKEY_CLASSES_ROOT",
        "HKU" => "HKEY_USERS",
        "HKCC" => "HKEY_CURRENT_CONFIG",
        _ => hive,
    };
    if rest.is_empty() {
        format!("Computer\\{}", full)
    } else {
        format!("Computer\\{}\\{}", full, rest)
    }
}

/// Opens Registry Editor at `key`: sets regedit's LastKey (per user) and
/// starts a new instance (`-m`), which reads it. regedit asks for UAC itself.
#[tauri::command(async)]
pub fn open_registry_key(key: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        let path = regedit_path(&key);
        let (k, _) = winreg::RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey_with_flags(
                "Software\\Microsoft\\Windows\\CurrentVersion\\Applets\\Regedit",
                KEY_SET_VALUE,
            )
            .map_err(|e| e.to_string())?;
        k.set_value("LastKey", &path).map_err(|e| e.to_string())?;
        dlog!("INFO", "registry", "open regedit at {}", path);
        // `start` goes through ShellExecute, so the UAC prompt works.
        hidden(Command::new("cmd").args(["/C", "start", "", "regedit.exe", "-m"]))
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = key;
        Err("Registry Editor is only available on Windows".into())
    }
}

/// Opens (or reuses) a small in-app browser window showing `url`.
/// The window has no address bar and no access to the app's commands
/// (it is not listed in any capability), and is gone after a restart.
#[tauri::command]
// async: creating a window from a sync command deadlocks on Windows.
pub async fn open_web_search(app: AppHandle, url: String, title: Option<String>) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) URLs allowed".to_string());
    }
    let parsed: tauri::Url = url.parse().map_err(|e| format!("bad url: {e}"))?;
    let title = title.unwrap_or_else(|| "Web search".to_string());
    dlog!("INFO", "web", "search window {}", url);
    if let Some(w) = app.get_webview_window("websearch") {
        w.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = w.set_title(&title);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "websearch", WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1000.0, 760.0)
        .min_inner_size(480.0, 360.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regedit_paths() {
        assert_eq!(
            regedit_path("HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\X"),
            "Computer\\HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\X"
        );
        assert_eq!(regedit_path("HKCU\\Software\\A"), "Computer\\HKEY_CURRENT_USER\\Software\\A");
    }
}
