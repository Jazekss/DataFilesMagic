//! Real Windows functionality. Only compiled meaningfully on Windows;
//! all functions are pure path construction and are safe to call anywhere.

use std::env;
use std::path::PathBuf;

fn system_drive() -> String {
    env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string())
}

fn user_profile() -> Option<PathBuf> {
    env::var_os("USERPROFILE").map(PathBuf::from)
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

    if let Some(profile) = user_profile() {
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

/// The three AppData roots for the dedicated AppData page.
pub fn appdata_roots() -> Vec<String> {
    let mut out = Vec::new();
    if let Some(profile) = user_profile() {
        push(&mut out, profile.join(r"AppData\Local"));
        push(&mut out, profile.join(r"AppData\Roaming"));
        push(&mut out, profile.join(r"AppData\LocalLow"));
    }
    out
}
