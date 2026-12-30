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

    /// Install dir candidates that are really shared uninstaller caches -
    /// never the app's own directory.
    fn is_installer_cache_dir(dir: &str) -> bool {
        let l = dir.to_lowercase().replace('/', "\\");
        l.contains("\\installshield installation information")
            || l.contains("\\package cache\\")
            || l.starts_with("c:\\windows")
    }

    /// Derives the install dir when the `InstallLocation` value is missing:
    /// `DisplayIcon` and `UninstallString` usually point at an exe inside
    /// the app folder (e.g. `<dir>\app.exe` or `<dir>\unins000.exe`).
    pub(super) fn derive_location(sub: &RegKey) -> Option<String> {
        for val in ["DisplayIcon", "UninstallString"] {
            let Ok(raw) = sub.get_value::<String, _>(val) else {
                continue;
            };
            let low = raw.to_lowercase();
            let Some(end) = low.find(".exe") else { continue };
            // Byte index from the lowercase copy is only safe to slice the
            // original at char boundaries - multibyte paths just skip.
            let Some(head) = raw.get(..end + 4) else { continue };
            let exe = head.trim().trim_matches('"');
            let exe_path = std::path::Path::new(exe);
            let Some(mut dir) = exe_path.parent() else {
                continue;
            };
            // Uninstallers often live one level below the install root:
            // `X:\Games\App\Uninstall\unins000.exe` → the app is `X:\Games\App`.
            let dir_name = dir
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let exe_stem = exe_path
                .file_stem()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let _ = &exe_stem;
            if dir_name.starts_with("unins")
                && dir.parent().map(|p| p.is_dir()).unwrap_or(false)
            {
                dir = dir.parent().unwrap();
            }
            let dir = dir.to_string_lossy().to_string();
            if dir.len() < 4 || is_installer_cache_dir(&dir) {
                continue;
            }
            if std::path::Path::new(&dir).is_dir() {
                return Some(dir);
            }
        }
        None
    }

    /// Last path segment is a generic container (Program Files, Apps...).
    pub(super) fn is_generic_dir(dir: &str) -> bool {
        let dn: String = std::path::Path::new(dir)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect();
        dn.len() < 3
            || [
                "programfiles", "programfilesx86", "programdata", "windows",
                "users", "commonfiles", "system32", "syswow64", "appdata",
                "local", "roaming", "locallow", "documents", "public",
                "desktop", "downloads", "tools", "programs", "software",
                "games", "apps", "app",
            ]
            .contains(&dn.as_str())
    }

    /// `UninstallString` points at an `unins*` / `uninstall*` exe inside
    /// `dir` (or its `Uninstall` subfolder).
    pub(super) fn uninstaller_in(sub: &RegKey, dir: &str) -> bool {
        let Ok(raw) = sub.get_value::<String, _>("UninstallString") else {
            return false;
        };
        // Only the exe path - arguments like "/currentuser" must not count.
        let Some(exe) = cmd_exe(&raw) else {
            return false;
        };
        let low = exe.to_lowercase().replace('/', "\\");
        let d = dir.to_lowercase();
        let Some(rest) = low
            .trim_start_matches('"')
            .strip_prefix(&format!("{}\\", d.trim_end_matches('\\')))
        else {
            return false;
        };
        let rest = rest.strip_prefix("uninstall\\").unwrap_or(rest);
        !rest.contains('\\') && (rest.starts_with("unins") || rest.starts_with("uninstall"))
    }

    /// A stated/derived location that is a generic container
    /// (`C:\Program Files`, `C:\ProgramData`, ...) can never be the
    /// app's own folder - look one level down for a child named like the
    /// product (`AIMP` -> `C:\Program Files\AIMP3`). A dir whose name
    /// shares nothing with the app (e.g. Composer resolving to
    /// `C:\ProgramData\Microsoft`) is dropped rather than shown wrongly.
    fn refine_location(name: &str, dir: String) -> Option<String> {
        let nn: String = name
            .to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect();
        let base = std::path::Path::new(&dir)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let dn: String = base.chars().filter(|c| c.is_alphanumeric()).collect();
        const GENERIC: &[&str] = &[
            "programfiles", "programfilesx86", "programdata", "windows",
            "users", "commonfiles", "system32", "syswow64", "appdata",
            "local", "roaming", "locallow", "documents", "public",
            "desktop", "downloads", "tools", "programs", "software",
            "games", "apps",
        ];
        let generic = GENERIC.contains(&dn.as_str());
        let shares =
            nn.len() >= 3 && dn.len() >= 3 && (nn.contains(&dn) || dn.contains(&nn));
        if shares && !generic {
            return Some(dir);
        }
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten().take(400) {
                if !e.file_type().map(|f| f.is_dir()).unwrap_or(false) {
                    continue;
                }
                let cn: String = e
                    .file_name()
                    .to_string_lossy()
                    .to_lowercase()
                    .chars()
                    .filter(|c| c.is_alphanumeric())
                    .collect();
                if cn.len() >= 3
                    && nn.len() >= 3
                    && (cn.contains(&nn) || nn.contains(&cn))
                {
                    return Some(e.path().to_string_lossy().to_string());
                }
            }
        }
        None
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
        // Component sub-entries belong to their parent product (e.g.
        // "Runtime Files x64" of an installed suite) - they are part of
        // that app's data, not standalone applications.
        if sub.get_value::<String, _>("ParentKeyName").is_ok() {
            return None;
        }
        if sub.get_value::<u32, _>("IsMinorUpdate").unwrap_or(0) == 1 {
            return None;
        }
        // Windows Updates, service packs and similar release metadata.
        let release_type: String = sub.get_value("ReleaseType").unwrap_or_default();
        if matches!(
            release_type.as_str(),
            "Hotfix" | "Update Rollup" | "Security Update" | "ServicePack" | "Update"
        ) {
            return None;
        }
        let size_kb: u64 = sub.get_value("EstimatedSize").unwrap_or(0);
        // Pure registration residue: no uninstall command, no location
        // and no size carries nothing actionable - these would just be
        // noise rows in the app list.
        let uninstall_raw: Option<String> = sub.get_value("UninstallString").ok();
        let has_uninstall = uninstall_raw
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let install_location = sub
            .get_value::<String, _>("InstallLocation")
            .ok()
            .filter(|s| {
                !s.trim().is_empty()
                    && std::path::Path::new(s.trim()).is_dir()
                    && !is_installer_cache_dir(s)
            })
            .and_then(|d| {
                // Steam writes the exact folder, whatever its name is
                // ("Counter-Strike 2" lives in "Counter-Strike Global
                // Offensive") - no name check needed.
                if sub_name.starts_with("Steam App ") {
                    Some(d.trim().to_string())
                } else {
                    refine_location(&name, d)
                }
            })
            .or_else(|| {
                let d = derive_location(sub)?;
                // A dir holding the app's own uninstaller is its install
                // root even when the folder name differs from the product
                // ("X:\Apps\OllamaApp" for "Ollama version 0.30.6").
                if uninstaller_in(sub, &d) && !is_generic_dir(&d) {
                    Some(d)
                } else {
                    refine_location(&name, d)
                }
            });
        if !has_uninstall && install_location.is_none() && size_kb == 0 {
            return None;
        }
        Some(InstalledApp {
            name,
            publisher: sub.get_value("Publisher").ok(),
            version: sub.get_value("DisplayVersion").ok(),
            install_location,
            uninstall_command: uninstall_raw,
            estimated_size_bytes: if size_kb > 0 {
                Some(size_kb * 1024)
            } else {
                None
            },
            registry_key: Some(format!("{}\\{}\\{}", hive_name, key_path, sub_name)),
            install_date: sub.get_value("InstallDate").ok(),
            kind: "desktop".to_string(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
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

    /// Executable path inside an uninstall/command string.
    fn cmd_exe(raw: &str) -> Option<String> {
        let low = raw.to_lowercase();
        let end = low.find(".exe")?;
        let head = raw.get(..end + 4)?;
        Some(head.trim().trim_matches('"').to_string())
    }

    /// Registry "orphans": uninstall entries whose targets are all gone -
    /// no live install dir, no live uninstaller. These are the leftovers
    /// Revo/Geek offer to delete after a failed/partial uninstall.
    /// `note` carries the reason; `install_location` keeps the dead path.
    pub fn list_registry_orphans() -> Vec<InstalledApp> {
        let mut out = Vec::new();
        // Top-level dir names per non-system drive - the "maybe it just
        // moved" cross-check the user asked for before deleting a key.
        let mut other_dirs: Vec<String> = Vec::new();
        for d in crate::drives::list_drives() {
            if d.mount.to_uppercase().starts_with('C') {
                continue;
            }
            if let Ok(rd) = std::fs::read_dir(&d.mount) {
                for e in rd.flatten() {
                    if e.file_type().map(|f| f.is_dir()).unwrap_or(false) {
                        other_dirs.push(e.path().to_string_lossy().to_string());
                    }
                }
            }
        }
        let norm = |s: &str| -> String {
            s.to_lowercase()
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect()
        };
        let nn_of = |p: &str| norm(p.rsplit(['\\', '/']).next().unwrap_or(p));

        for (hive_name, hive, path) in uninstall_keys() {
            let Ok(root) = hive.open_subkey(path) else {
                continue;
            };
            for name in root.enum_keys().flatten() {
                let Ok(sub) = root.open_subkey(&name) else {
                    continue;
                };
                let display: String = match sub.get_value::<String, _>("DisplayName") {
                    Ok(v) if !v.trim().is_empty() => v,
                    _ => continue,
                };
                // Component/update entries belong to a parent product -
                // never treated as orphans on their own.
                if sub.get_value::<u32, _>("SystemComponent").unwrap_or(0) == 1
                    || sub.get_value::<String, _>("ParentKeyName").is_ok()
                    || sub.get_value::<u32, _>("IsMinorUpdate").unwrap_or(0) == 1
                {
                    continue;
                }
                let raw_loc: Option<String> =
                    sub.get_value("InstallLocation").ok();
                let loc_alive = raw_loc
                    .as_deref()
                    .map(|s| std::path::Path::new(s.trim()).is_dir())
                    .unwrap_or(false)
                    || derive_location(&sub).is_some();
                let uninst_raw: Option<String> =
                    sub.get_value("UninstallString").ok();
                let uninst_exe = uninst_raw
                    .as_deref()
                    .and_then(cmd_exe);
                let uninst_alive = uninst_exe
                    .as_deref()
                    .map(|p| std::path::Path::new(p).exists())
                    .unwrap_or(false);
                if loc_alive || uninst_alive {
                    continue; // still points at something real
                }
                // "Maybe it moved": same-named folder on another drive.
                let nn = norm(&display);
                let moved = if nn.len() >= 4 {
                    other_dirs
                        .iter()
                        .find(|d| nn_of(d) == nn)
                        .cloned()
                } else {
                    None
                };
                let note = match (&moved, &uninst_exe, &raw_loc) {
                    (Some(p), _, _) => format!("moved_maybe:{}", p),
                    (_, Some(e), _) if !uninst_alive => {
                        format!("missing_uninstaller:{}", e)
                    }
                    (_, _, Some(l)) if !loc_alive => {
                        format!("missing_install:{}", l.trim())
                    }
                    _ => "empty_record".to_string(),
                };
                out.push(InstalledApp {
                    name: display,
                    publisher: sub.get_value("Publisher").ok(),
                    version: sub.get_value("DisplayVersion").ok(),
                    install_location: moved.or(raw_loc),
                    uninstall_command: uninst_raw,
                    estimated_size_bytes: None,
                    registry_key: Some(format!(
                        "{}\\{}\\{}",
                        hive_name, path, name
                    )),
                    install_date: sub.get_value("InstallDate").ok(),
                    kind: "registry_orphan".to_string(),
                    note: Some(note),
is_game: false, is_new: false, first_seen_at: None,
                });
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.registry_key == b.registry_key);
        out
    }

    /// Microsoft Store / Appx packages via read-only PowerShell query.
    pub fn list_store_apps() -> Vec<InstalledApp> {
        let mut ps = Command::new("powershell");
        {
            // No console window flash in the installed (GUI) build.
            use std::os::windows::process::CommandExt;
            ps.creation_flags(0x0800_0000);
        }
        let output = ps
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-AppxPackage | Select-Object Name,Publisher,Version,InstallLocation | ConvertTo-Json -Depth 2 -Compress",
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
                        .and_then(publisher_from_dn),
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
            note: None,
is_game: false, is_new: false, first_seen_at: None,
                })
            })
            .collect()
    }

    /// `"key"\t\t"value"` parser for Valve ACF/VDF files.
    /// Readable publisher from an Appx certificate subject
    /// ("CN=Microsoft Windows, O=Microsoft Corporation, ...") - the O=
    /// part, else CN=; GUID-like CNs are dropped.
    pub fn publisher_from_dn(dn: &str) -> Option<String> {
        let part = |k: &str| {
            dn.split(',')
                .map(|x| x.trim())
                .find_map(|x| x.strip_prefix(k))
                .map(|x| x.trim_matches('"').trim().to_string())
                .filter(|x| !x.is_empty())
        };
        let v = part("O=").or_else(|| part("CN="))?;
        let hexish = v.len() >= 30 && v.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
        if hexish { None } else { Some(v) }
    }

    fn vdf_value(line: &str, key: &str) -> Option<String> {
        let t = line.trim_start();
        if !t.starts_with(&format!("\"{}\"", key)) {
            return None;
        }
        let parts: Vec<&str> = t.split('"').collect();
        if parts.len() >= 4 {
            Some(parts[3].to_string())
        } else {
            None
        }
    }

    /// Steam libraries: `libraryfolders.vdf` lists every library path;
    /// each `<lib>\steamapps\appmanifest_*.acf` carries appid, the real
    /// game name and its install dir under `common\`.
    fn steam_games() -> Vec<InstalledApp> {
        let mut libs: Vec<std::path::PathBuf> = vec![
            std::path::PathBuf::from(r"C:\Program Files (x86)\Steam"),
            std::path::PathBuf::from(r"C:\Program Files\Steam"),
        ];
        for base in libs.clone() {
            let vdf = base.join(r"steamapps\libraryfolders.vdf");
            if let Ok(text) = std::fs::read_to_string(&vdf) {
                for line in text.lines() {
                    if let Some(p) = vdf_value(line, "path") {
                        libs.push(std::path::PathBuf::from(p.replace("\\\\", "\\")));
                    }
                }
            }
        }
        steam_games_in(&libs)
    }

    /// Games of the given Steam libraries, each app id once.
    /// `libraryfolders.vdf` lists the main Steam folder too, so the same
    /// library usually arrives here twice.
    pub(super) fn steam_games_in(libs: &[std::path::PathBuf]) -> Vec<InstalledApp> {
        let mut out = Vec::new();
        let mut seen_libs = std::collections::HashSet::new();
        let mut seen_ids = std::collections::HashSet::new();
        for lib in libs {
            let key = lib
                .to_string_lossy()
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_lowercase();
            if !seen_libs.insert(key) {
                continue;
            }
            let steamapps = lib.join("steamapps");
            let rd = match std::fs::read_dir(&steamapps) {
                Ok(r) => r,
                Err(_) => continue,
            };
            for e in rd.flatten() {
                let fname = e.file_name().to_string_lossy().to_string();
                if !(fname.starts_with("appmanifest_") && fname.ends_with(".acf")) {
                    continue;
                }
                let text = match std::fs::read_to_string(e.path()) {
                    Ok(t) => t,
                    Err(_) => continue,
                };
                let mut name = None;
                let mut installdir = None;
                for line in text.lines() {
                    if name.is_none() {
                        name = vdf_value(line, "name");
                    }
                    if installdir.is_none() {
                        installdir = vdf_value(line, "installdir");
                    }
                    if name.is_some() && installdir.is_some() {
                        break;
                    }
                }
                let appid = fname
                    .trim_start_matches("appmanifest_")
                    .trim_end_matches(".acf")
                    .to_string();
                if let (Some(name), Some(dir)) = (name, installdir) {
                    if !seen_ids.insert(appid.clone()) {
                        continue;
                    }
                    out.push(InstalledApp {
                        name,
                        publisher: Some("Steam".to_string()),
                        version: None,
                        install_location: Some(
                            steamapps
                                .join("common")
                                .join(dir)
                                .to_string_lossy()
                                .to_string(),
                        ),
                        uninstall_command: Some(format!("steam://uninstall/{}", appid)),
                        estimated_size_bytes: None,
                        registry_key: None,
                        install_date: None,
                        kind: "game".to_string(),
                note: None,
is_game: false, is_new: false, first_seen_at: None,
                    });
                }
            }
        }
        out
    }

    /// Epic Games Launcher install database: ProgramData JSON with
    /// `InstallationList` entries (InstallLocation + AppName).
    fn epic_games() -> Vec<InstalledApp> {
        let path = std::path::Path::new(
            r"C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat",
        );
        let text = match std::fs::read_to_string(path) {
            Ok(t) => t,
            Err(_) => return Vec::new(),
        };
        let v: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => return Vec::new(),
        };
        v["InstallationList"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|it| {
                        let loc = it["InstallLocation"].as_str()?;
                        let name = it["DisplayName"]
                            .as_str()
                            .or_else(|| it["AppName"].as_str())?
                            .to_string();
                        if name.is_empty() {
                            return None;
                        }
                        Some(InstalledApp {
                            name,
                            publisher: Some("Epic Games".to_string()),
                            version: it["AppVersion"].as_str().map(|s| s.to_string()),
                            install_location: Some(loc.to_string()),
                            uninstall_command: None,
                            estimated_size_bytes: None,
                            registry_key: None,
                            install_date: None,
                            kind: "game".to_string(),
                note: None,
is_game: false, is_new: false, first_seen_at: None,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Games known to launchers (Steam manifests, Epic install db) -
    /// they carry real names + install dirs even when the registry has
    /// no uninstall entry.
    pub fn list_launcher_games() -> Vec<InstalledApp> {
        let mut out = steam_games();
        out.extend(epic_games());
        out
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

#[cfg(windows)]
pub fn list_launcher_games() -> Vec<InstalledApp> {
    imp::list_launcher_games()
}

#[cfg(windows)]
pub fn list_registry_orphans() -> Vec<InstalledApp> {
    imp::list_registry_orphans()
}

#[cfg(not(windows))]
pub fn list_installed_apps() -> Vec<InstalledApp> {
    platform::mock::mock_installed_apps()
}

#[cfg(not(windows))]
pub fn list_store_apps() -> Vec<InstalledApp> {
    platform::mock::mock_store_apps()
}

#[cfg(not(windows))]
pub fn list_launcher_games() -> Vec<InstalledApp> {
    Vec::new()
}

#[cfg(not(windows))]
pub fn list_registry_orphans() -> Vec<InstalledApp> {
    Vec::new()
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn steam_library_listed_twice_gives_each_game_once() {
        let d = tempfile::tempdir().unwrap();
        let apps = d.path().join("steamapps");
        std::fs::create_dir_all(&apps).unwrap();
        for (id, name, dir) in [
            ("730", "Counter-Strike 2", "Counter-Strike Global Offensive"),
            ("228980", "Steamworks Common Redistributables", "Steamworks Shared"),
        ] {
            std::fs::write(
                apps.join(format!("appmanifest_{id}.acf")),
                format!("\"AppState\"\n{{\n\t\"name\"\t\t\"{name}\"\n\t\"installdir\"\t\t\"{dir}\"\n}}\n"),
            )
            .unwrap();
        }
        let same = std::path::PathBuf::from(format!("{}\\", d.path().display()).to_uppercase());
        let got = super::imp::steam_games_in(&[d.path().to_path_buf(), same]);
        assert_eq!(got.len(), 2, "{:?}", got.iter().map(|g| &g.name).collect::<Vec<_>>());
    }
}
