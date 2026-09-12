//! Installed apps enumeration.
//!
//! Windows: reads HKLM/HKCU Uninstall registry keys (read-only) and lists
//! Microsoft Store apps via `Get-AppxPackage` (read-only).
//! Other platforms: returns mock data for UI development.

#[cfg(not(windows))]
use crate::platform;
use crate::types::InstalledApp;

#[cfg(windows)]
mod imp {
    use crate::types::InstalledApp;
    use std::process::Command;
    use winreg::enums::*;
    use winreg::RegKey;

    /// (hive label, hive, key path)
    fn uninstall_keys() -> Vec<(&'static str, RegKey, &'static str)> {
        vec![
            (
                "HKLM",
                RegKey::predef(HKEY_LOCAL_MACHINE),
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
            (
                "HKLM",
                RegKey::predef(HKEY_LOCAL_MACHINE),
                r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
            (
                "HKCU",
                RegKey::predef(HKEY_CURRENT_USER),
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
        ]
    }

    fn read_subkey(
        hive_name: &str,
        key_path: &str,
        sub_name: &str,
        sub: &RegKey,
    ) -> Option<InstalledApp> {
        let name: String = sub.get_value("DisplayName").ok()?;
        if name.trim().is_empty() {
            return None;
        }
        // Skip system components and pure updates/drivers.
        let system_component: u32 = sub.get_value("SystemComponent").unwrap_or(0);
        if system_component == 1 {
            return None;
        }
        let size_kb: u64 = sub.get_value("EstimatedSize").unwrap_or(0);
        Some(InstalledApp {
            name,
            publisher: sub.get_value("Publisher").ok(),
            version: sub.get_value("DisplayVersion").ok(),
            install_location: sub.get_value("InstallLocation").ok(),
            uninstall_command: sub.get_value("UninstallString").ok(),
            estimated_size_bytes: if size_kb > 0 {
                Some(size_kb * 1024)
            } else {
                None
            },
            registry_key: Some(format!("{}\\{}\\{}", hive_name, key_path, sub_name)),
            install_date: sub.get_value("InstallDate").ok(),
            kind: "desktop".to_string(),
        })
    }

    pub fn list_installed_apps() -> Vec<InstalledApp> {
        let mut out = Vec::new();
        for (hive_name, hive, path) in uninstall_keys() {
            if let Ok(root) = hive.open_subkey(path) {
                for name in root.enum_keys().flatten() {
                    if let Ok(sub) = root.open_subkey(&name) {
                        if let Some(app) = read_subkey(hive_name, path, &name, &sub) {
                            out.push(app);
                        }
                    }
                }
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.name == b.name);
        out
    }

    /// Microsoft Store / Appx packages via read-only PowerShell query.
    pub fn list_store_apps() -> Vec<InstalledApp> {
        let output = Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-AppxPackage | Select-Object Name,Version,InstallLocation | ConvertTo-Json -Depth 2 -Compress",
            ])
            .output();
        let output = match output {
            Ok(o) if o.status.success() => o,
            _ => return Vec::new(),
        };
        let text = String::from_utf8_lossy(&output.stdout);
        let parsed: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => return Vec::new(),
        };
        let items: Vec<&serde_json::Value> = match &parsed {
            serde_json::Value::Array(a) => a.iter().collect(),
            serde_json::Value::Object(_) => vec![&parsed],
            _ => Vec::new(),
        };
        items
            .into_iter()
            .filter_map(|v| {
                let name = v.get("Name")?.as_str()?.to_string();
                Some(InstalledApp {
                    name,
                    publisher: v
                        .get("Publisher")
                        .and_then(|p| p.as_str())
                        .map(|s| s.to_string()),
                    version: v
                        .get("Version")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string()),
                    install_location: v
                        .get("InstallLocation")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string()),
                    uninstall_command: None,
                    estimated_size_bytes: None,
                    registry_key: None,
                    install_date: None,
                    kind: "store".to_string(),
                })
            })
            .collect()
    }
}

#[cfg(windows)]
pub fn list_installed_apps() -> Vec<InstalledApp> {
    imp::list_installed_apps()
}

#[cfg(windows)]
pub fn list_store_apps() -> Vec<InstalledApp> {
    imp::list_store_apps()
}

#[cfg(not(windows))]
pub fn list_installed_apps() -> Vec<InstalledApp> {
    platform::mock::mock_installed_apps()
}

#[cfg(not(windows))]
pub fn list_store_apps() -> Vec<InstalledApp> {
    platform::mock::mock_store_apps()
}
