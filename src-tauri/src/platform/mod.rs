//! Platform abstraction.
//!
//! - `windows`  - real Windows functionality (primary target).
//! - `linux`    - dev-only stubs; never presents itself as a Windows scan.
//! - `mock`     - demo data for UI development, tests and screenshots.

pub mod linux;
pub mod mock;
pub mod windows;

/// "windows" | "linux-dev" | "demo"
pub fn mode() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux-dev"
    } else {
        "demo"
    }
}

pub fn is_windows() -> bool {
    cfg!(windows)
}

/// When true the backend serves mock data instead of touching the real FS.
/// On non-Windows hosts mock data is mandatory: Linux paths must never be
/// presented as a real Windows scan result.
pub fn use_mock_data(user_override: bool) -> bool {
    if cfg!(windows) {
        user_override
    } else {
        true
    }
}

pub fn default_scan_targets() -> Vec<String> {
    if is_windows() {
        windows::default_scan_targets()
    } else {
        mock::default_scan_targets()
    }
}

/// Structured scan targets grouped by drive (see `windows::scan_targets`).
pub fn scan_targets() -> Vec<crate::types::ScanTarget> {
    if is_windows() {
        windows::scan_targets()
    } else {
        mock::scan_targets()
    }
}
