//! Update in place: downloads the new installer in the background and runs
//! it silently over the installed version (`/S /UPDATE`), without the
//! wizard and without uninstalling first. The release exe always runs as
//! administrator, so neither the installer nor the restart asks for UAC
//! again (`/DFMSTART`, see windows/hooks.nsh; Tauri's own `/R` would start
//! the app without rights and bring up another prompt).
//!
//! The installer runs with administrator rights, so it is only accepted
//! from this project's GitHub releases and only with a matching SHA-256.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, State};

const PREFIX: &str = "https://github.com/Jazekss/DataFilesMagic/releases/download/";

/// File operations that must not be cut off by closing the app.
static BUSY: AtomicUsize = AtomicUsize::new(0);

pub struct BusyGuard;
impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.fetch_sub(1, Ordering::SeqCst);
    }
}
/// Held while folders are being moved, cleaned up or relinked.
pub fn busy() -> BusyGuard {
    BUSY.fetch_add(1, Ordering::SeqCst);
    BusyGuard
}
pub fn is_busy() -> bool {
    BUSY.load(Ordering::SeqCst) > 0
}

#[derive(Default)]
pub struct UpdateState {
    /// Downloaded installer and its verified SHA-256.
    file: Mutex<Option<(PathBuf, String)>>,
    on_close: AtomicBool,
}

fn url_ok(url: &str) -> bool {
    url.starts_with(PREFIX)
        && url.to_ascii_lowercase().ends_with(".exe")
        && !url.contains("..")
        && url.chars().all(|c| c.is_ascii_alphanumeric() || "/:.-_+".contains(c))
}

/// "sha256:<64 hex>" (GitHub's asset digest) -> lowercase hex.
fn parse_digest(d: &str) -> Option<String> {
    let h = d.trim().trim_start_matches("sha256:").to_ascii_lowercase();
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then_some(h)
}

fn sha256_of(p: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let data = std::fs::read(p).map_err(|e| e.to_string())?;
    Ok(Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect())
}

/// Downloads the installer to the temp folder; emits `update-progress` (0-100).
#[tauri::command(async)]
pub fn update_download(
    app: AppHandle,
    state: State<UpdateState>,
    url: String,
    digest: String,
    size: u64,
) -> Result<(), String> {
    if !url_ok(&url) {
        return Err("download address not allowed".into());
    }
    let want = parse_digest(&digest).ok_or("the release has no SHA-256")?;
    let mut slot = state.file.lock();
    *slot = None;
    let target = std::env::temp_dir().join("DataFilesMagic-update-setup.exe");
    let _ = std::fs::remove_file(&target);
    dlog!("INFO", "update", "download {}", url);
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-L", "--fail", "--silent", "--show-error", "--proto-redir", "=https", "--connect-timeout", "20", "-o"])
        .arg(&target)
        .arg(&url)
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("curl: {e}"))?;
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        let got = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
        if size > 0 {
            let _ = app.emit("update-progress", (got * 100 / size).min(99));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    if sha256_of(&target)? != want {
        let _ = std::fs::remove_file(&target);
        dlog!("WARN", "update", "SHA-256 mismatch");
        return Err("SHA-256 does not match".into());
    }
    *slot = Some((target, want));
    let _ = app.emit("update-progress", 100u64);
    Ok(())
}

fn launch(state: &UpdateState, restart: bool) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("dev_build".into());
    }
    let (path, sha) = state.file.lock().clone().ok_or("nothing downloaded")?;
    if sha256_of(&path)? != sha {
        return Err("SHA-256 does not match".into());
    }
    run_elevated(&path, if restart { "/S /UPDATE /DFMSTART" } else { "/S /UPDATE" })?;
    dlog!("INFO", "update", "installer started, restart={}", restart);
    Ok(())
}

/// Installs now and starts the new version. Refused UAC = the app stays open.
#[tauri::command(async)]
pub fn update_install(app: AppHandle, state: State<UpdateState>) -> Result<(), String> {
    if is_busy() {
        return Err("busy".into());
    }
    launch(&state, true)?;
    app.exit(0);
    Ok(())
}

/// Installs when the user closes the app (`on` = false cancels it).
#[tauri::command]
pub fn update_on_close(state: State<UpdateState>, on: bool) {
    state.on_close.store(on, Ordering::SeqCst);
}

/// Main window closed: finish running file operations, install a waiting
/// update, then end the process (the hidden treemap window would otherwise
/// keep it alive).
pub fn finish_and_exit(app: AppHandle) {
    use tauri::Manager;
    std::thread::spawn(move || {
        while is_busy() {
            std::thread::sleep(Duration::from_millis(300));
        }
        let st = app.state::<UpdateState>();
        if st.on_close.load(Ordering::SeqCst) {
            if let Err(e) = launch(&st, false) {
                dlog!("WARN", "update", "install on close: {}", e);
            }
        }
        app.exit(0);
    });
}

#[cfg(windows)]
fn run_elevated(path: &Path, args: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (verb, file, args) = (w("runas"), w(&path.to_string_lossy()), w(args));
    let r = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            args.as_ptr(),
            std::ptr::null(),
            1,
        )
    } as isize;
    match r {
        r if r > 32 => Ok(()),
        5 => Err("refused".into()),
        r => Err(format!("could not start the installer ({r})")),
    }
}
#[cfg(not(windows))]
fn run_elevated(_: &Path, _: &str) -> Result<(), String> {
    Err("only available on Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_own_release_downloads() {
        assert!(url_ok(&format!("{PREFIX}v1.0.0/DataFilesMagic_1.0.0_x64-setup.exe")));
        assert!(!url_ok("https://github.com/Other/DataFilesMagic/releases/download/v1/a.exe"));
        assert!(!url_ok(&format!("{PREFIX}../../../../Other/x/a.exe")));
        assert!(!url_ok(&format!("{PREFIX}v1/a.zip")));
        assert!(!url_ok(&format!("{PREFIX}v1/a b.exe")));
    }

    #[test]
    fn digest_must_be_sha256() {
        let h = "AB".repeat(32);
        assert_eq!(parse_digest(&format!("sha256:{h}")), Some(h.to_lowercase()));
        assert_eq!(parse_digest(""), None);
        assert_eq!(parse_digest("sha256:abc"), None);
    }

    #[test]
    fn busy_is_released() {
        let a = busy();
        let b = busy();
        drop(a);
        assert!(is_busy());
        drop(b);
        assert!(!is_busy());
    }
}
