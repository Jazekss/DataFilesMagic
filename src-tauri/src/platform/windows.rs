//! Real Windows functionality. Only compiled meaningfully on Windows;
//! all functions are pure path construction and are safe to call anywhere.

use crate::types::ScanTarget;
use std::env;
use std::path::PathBuf;
use std::process::Command;

fn system_drive() -> String {
    env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string())
}

fn user_profile() -> Option<PathBuf> {
    env::var_os("USERPROFILE").map(PathBuf::from)
}

/// All real user profiles on this machine. When the app runs elevated,
/// USERPROFILE points at the admin/sandbox account (e.g.
/// `C:\Users\CodexSandboxOnline`) instead of the interactive user's
/// profile - the `ProfileList` registry is the source of truth, with the
/// env var only as a fallback. Service accounts and the `Default`/
/// `Public` pseudo-profiles are excluded.
pub fn user_profiles() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_LOCAL_MACHINE;
        use winreg::RegKey;
        if let Ok(pl) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList",
        ) {
            for k in pl.enum_keys().flatten() {
                if let Ok(sub) = pl.open_subkey(&k) {
                    if let Ok(img) = sub.get_value::<String, _>("ProfileImagePath") {
                        let p = PathBuf::from(img);
                        if p.is_dir() {
                            out.push(p);
                        }
                    }
                }
            }
        }
    }
    if let Some(p) = user_profile() {
        if p.is_dir() && !out.iter().any(|x| x == &p) {
            out.push(p);
        }
    }
    out.retain(|p| {
        let l = p.to_string_lossy().to_lowercase();
        !l.contains("\\systemprofile")
            && !l.contains("\\localservice")
            && !l.contains("\\networkservice")
            && !l.ends_with("\\default")
            && !l.ends_with("\\public")
    });
    out.sort();
    out
}

fn push(out: &mut Vec<String>, p: PathBuf) {
    out.push(p.to_string_lossy().to_string());
}

/// Default scan targets per spec:
/// C:\, user profile, AppData Local/Roaming/LocalLow, Documents, Downloads,
/// Saved Games, ProgramData, Program Files, Program Files (x86).
pub fn default_scan_targets() -> Vec<String> {
    let mut out = Vec::new();
    let drive = system_drive();
    out.push(format!("{}\\", drive));

    for profile in user_profiles() {
        push(&mut out, profile.clone());
        push(&mut out, profile.join(r"AppData\Local"));
        push(&mut out, profile.join(r"AppData\Roaming"));
        push(&mut out, profile.join(r"AppData\LocalLow"));
        push(&mut out, profile.join("Documents"));
        push(&mut out, profile.join("Downloads"));
        push(&mut out, profile.join("Saved Games"));
    }

    push(&mut out, PathBuf::from(format!(r"{}\ProgramData", drive)));
    push(&mut out, PathBuf::from(format!(r"{}\Program Files", drive)));
    if let Ok(pf86) = env::var("ProgramFiles(x86)") {
        push(&mut out, PathBuf::from(pf86));
    } else {
        push(
            &mut out,
            PathBuf::from(format!(r"{}\Program Files (x86)", drive)),
        );
    }
    out
}

/// The interactive (console) user's profile dir. USERPROFILE lies when
/// the app runs elevated (it becomes the admin/sandbox account), so the
/// console session user is queried via WMI; falls back to USERPROFILE,
/// then to the first known profile.
pub fn primary_profile() -> String {
    // The console user does not change while the app runs; asking WMI on
    // every page switch started a PowerShell process each time.
    static CACHE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    CACHE.get_or_init(primary_profile_uncached).clone()
}

/// Hides the console window of a helper process. A GUI app (the installed
/// build) has no console of its own, so without this flag every PowerShell
/// call flashes a window.
fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn primary_profile_uncached() -> String {
    let profiles = user_profiles();
    let from_wmi = hidden(&mut Command::new("powershell"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-CimInstance Win32_ComputerSystem).UserName",
        ])
        .output()
        .ok()
        .and_then(|o| {
            if !o.status.success() {
                return None;
            }
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            // "DOMAIN\user" / "MACHINE\user" -> just the login name
            s.rsplit('\\').next().map(|u| u.to_string())
        });
    if let Some(user) = from_wmi {
        if let Some(p) = profiles.iter().find(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().eq_ignore_ascii_case(&user))
                .unwrap_or(false)
        }) {
            return p.to_string_lossy().to_string();
        }
        // Session user has no matching dir name - try C:\Users\<name>
        let guess = PathBuf::from(format!("C:\\Users\\{}", user));
        if guess.is_dir() {
            return guess.to_string_lossy().to_string();
        }
    }
    if let Some(p) = user_profile() {
        if p.is_dir() {
            return p.to_string_lossy().to_string();
        }
    }
    profiles
        .first()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// AppData Local/Roaming/LocalLow for EVERY real user profile - when
/// elevated, USERPROFILE alone would only show the admin/sandbox
/// account's AppData, hiding the actual user's folders.
pub fn appdata_roots() -> Vec<String> {
    let mut out = Vec::new();
    for profile in user_profiles() {
        push(&mut out, profile.join(r"AppData\Local"));
        push(&mut out, profile.join(r"AppData\Roaming"));
        push(&mut out, profile.join(r"AppData\LocalLow"));
    }
    out
}

/// Structured scan targets grouped by drive:
/// - the system drive gets granular entries (whole drive, user profile,
///   AppData Local/Roaming/LocalLow, Documents, Downloads, Saved Games,
///   ProgramData, Program Files, Program Files (x86));
/// - every other mounted drive is offered as a single whole-drive root.
pub fn scan_targets() -> Vec<ScanTarget> {
    let mut out: Vec<ScanTarget> = Vec::new();
    let drive = system_drive(); // e.g. "C:"
    let root = format!("{}\\", drive);

    let mut tgt = |path: String, drive: &str, kind: &str| {
        out.push(ScanTarget {
            path,
            drive: drive.to_string(),
            kind: kind.to_string(),
        });
    };

    tgt(root.clone(), &root, "drive");
    // Primary (interactive) user: profile + AppData zones + Documents.
    // Other real profiles under <sys>\Users: the profile root only, kind
    // "other_user" (shown in the UI behind the "All users" toggle).
    // Service/sandbox profiles outside \Users (MariaDB...) are skipped.
    let primary = PathBuf::from(primary_profile());
    let users_dir = format!("{}\\users\\", drive.to_lowercase());
    for profile in user_profiles() {
        let pl = profile.to_string_lossy().to_lowercase();
        if !pl.starts_with(&users_dir) {
            continue;
        }
        let is_primary = pl == primary.to_string_lossy().to_lowercase();
        if !is_primary {
            tgt(profile.to_string_lossy().to_string(), &root, "other_user");
            continue;
        }
        tgt(profile.to_string_lossy().to_string(), &root, "user");
        for sub in [
            r"AppData\Local",
            r"AppData\LocalLow",
            r"AppData\Roaming",
            "Documents",
        ] {
            tgt(profile.join(sub).to_string_lossy().to_string(), &root, "user");
        }
    }
    for p in [
        format!(r"{}\ProgramData", drive),
        format!(r"{}\Program Files", drive),
        env::var("ProgramFiles(x86)")
            .unwrap_or_else(|_| format!(r"{}\Program Files (x86)", drive)),
    ] {
        tgt(p, &root, "system");
    }

    // Other drives: whole-drive root only - no per-user folder breakdown.
    for d in crate::drives::list_drives() {
        if !d.mount.eq_ignore_ascii_case(&root) {
            tgt(d.mount.clone(), &d.mount, "drive");
        }
    }
    out
}
