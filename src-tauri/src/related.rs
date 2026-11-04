//! Geek-Uninstaller-style relation discovery. For a known application
//! (registry/Store/launcher/custom record) this probes the well-known
//! data zones and the registry for folders and keys that belong to it -
//! without requiring those locations to have been inside a scan target.
//!
//! Sources (same idea as real uninstallers, analysis-only):
//!   1. the recorded install location itself;
//!   2. name/publisher match against AppData Local/Roaming/LocalLow,
//!      ProgramData, Documents, Saved Games children (vendor containers
//!      like `ProgramData\Adobe` are descended one level);
//!   3. `HKCU/HKLM\Software\<Vendor>\<App>`-style registry keys;
//!   4. Inno Setup `unins*.dat` logs inside the install dir - they hold
//!      the exact list of files/dirs/registry the installer wrote, so
//!      string extraction yields every related path it knows about.

use crate::types::InstalledApp;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
pub struct AppRelation {
    pub path: String,
    /// "install" | "appdata" | "programdata" | "documents" |
    /// "savedgames" | "profile" | "registry" | "uninstall_log"
    pub kind: String,
    /// "install_location" | "name_match" | "publisher" | "inno_log" | "reg_key"
    pub source: String,
    pub exists: bool,
}

/// Lowercase alphanumeric-only comparison key ("DAEMON Tools Lite" ->
/// "daemontoolslite"). Company suffixes are dropped so "Disc Soft Ltd."
/// still matches a "Disc Soft" folder.
fn norm(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        }
    }
    // Trim common company suffixes from the END only.
    for suf in ["ltd", "inc", "llc", "corp", "corporation", "gmbh", "sia"] {
        if out.len() > suf.len() && out.ends_with(suf) {
            out.truncate(out.len() - suf.len());
            break;
        }
    }
    out
}

fn push_rel(
    out: &mut Vec<AppRelation>,
    seen: &mut HashSet<String>,
    path: String,
    kind: &str,
    source: &str,
) {
    let key = path.trim_end_matches('\\').to_lowercase();
    if !seen.insert(key) {
        return;
    }
    out.push(AppRelation {
        exists: kind == "registry" || Path::new(&path).exists(),
        path,
        kind: kind.to_string(),
        source: source.to_string(),
    });
}

/// Well-known data zones where installers scatter per-app folders.
fn data_zones() -> Vec<(PathBuf, &'static str)> {
    let mut out = Vec::new();
    if let Ok(p) = std::env::var("APPDATA") {
        out.push((PathBuf::from(p), "appdata"));
    }
    if let Ok(p) = std::env::var("LOCALAPPDATA") {
        let local = PathBuf::from(p);
        out.push((local.clone(), "appdata"));
        out.push((local.join("..").join("LocalLow"), "appdata"));
    }
    if let Ok(p) = std::env::var("ProgramData") {
        out.push((PathBuf::from(p), "programdata"));
    }
    if let Ok(p) = std::env::var("USERPROFILE") {
        let prof = PathBuf::from(p);
        out.push((prof.join("Documents"), "documents"));
        out.push((prof.join("Saved Games"), "savedgames"));
    }
    out
}

/// Does `folder` (normalized) belong to this app? Exact/contained match
/// on the app name, or a vendor-name match for container folders.
fn name_hits(dir_norm: &str, name_n: &str, pub_n: &str) -> Option<&'static str> {
    if dir_norm.is_empty() {
        return None;
    }
    if name_n.len() >= 4
        && (dir_norm == name_n
            || (dir_norm.len() >= 4 && name_n.contains(dir_norm))
            || dir_norm.contains(name_n))
    {
        return Some("name_match");
    }
    if pub_n.len() >= 4 && (dir_norm == pub_n || pub_n.contains(dir_norm)) {
        return Some("publisher");
    }
    None
}

/// Enumerates the direct children of `zone` plus (for vendor containers)
/// their children - the level where per-app folders actually live.
fn probe_zone(
    zone: &Path,
    kind: &str,
    name_n: &str,
    pub_n: &str,
    out: &mut Vec<AppRelation>,
    seen: &mut HashSet<String>,
) {
    let rd = match std::fs::read_dir(zone) {
        Ok(r) => r,
        Err(_) => return,
    };
    for e in rd.flatten().take(2000) {
        if !e.file_type().map(|f| f.is_dir()).unwrap_or(false) {
            continue;
        }
        let dn = norm(&e.file_name().to_string_lossy());
        let p = e.path();
        match name_hits(&dn, name_n, pub_n) {
            Some(src) => push_rel(
                out,
                seen,
                p.to_string_lossy().to_string(),
                kind,
                src,
            ),
            // A folder named exactly after the vendor is a container:
            // look one level deeper for the product itself.
            None if pub_n.len() >= 4 && dn == pub_n => {
                if let Ok(sub) = std::fs::read_dir(&p) {
                    for s in sub.flatten().take(500) {
                        if s.file_type().map(|f| f.is_dir()).unwrap_or(false)
                            && name_hits(
                                &norm(&s.file_name().to_string_lossy()),
                                name_n,
                                "",
                            )
                            .is_some()
                        {
                            push_rel(
                                out,
                                seen,
                                s.path().to_string_lossy().to_string(),
                                kind,
                                "name_match",
                            );
                        }
                    }
                }
            }
            None => {}
        }
    }
}

/// `HKCU\Software\Disc Soft` style keys - the vendor/product registry
/// tree where per-app settings live. Read-only enumeration.
#[cfg(windows)]
fn registry_relations(
    name_n: &str,
    pub_n: &str,
    out: &mut Vec<AppRelation>,
    seen: &mut HashSet<String>,
) {
    use winreg::enums::*;
    use winreg::RegKey;
    // (hive, subkey to open, reg.exe-style display prefix). The old code
    // opened "HKCU\SOFTWARE" *under* HKCU, which never existed.
    let roots: [(RegKey, &str, &str); 4] = [
        (RegKey::predef(HKEY_CURRENT_USER), "SOFTWARE", "HKCU\\SOFTWARE"),
        (RegKey::predef(HKEY_LOCAL_MACHINE), "SOFTWARE", "HKLM\\SOFTWARE"),
        (
            RegKey::predef(HKEY_LOCAL_MACHINE),
            "SOFTWARE\\WOW6432Node",
            "HKLM\\SOFTWARE\\WOW6432Node",
        ),
        (
            RegKey::predef(HKEY_CURRENT_USER),
            "SOFTWARE\\WOW6432Node",
            "HKCU\\SOFTWARE\\WOW6432Node",
        ),
    ];
    for (hive, open, sub) in roots {
        let Ok(sw) = hive.open_subkey(open) else {
            continue;
        };
        for key_name in sw.enum_keys().flatten() {
            let kn = norm(&key_name);
            let src = name_hits(&kn, name_n, pub_n);
            let full = format!("{}\\{}", sub, key_name);
            match src {
                Some(s) => push_rel(out, seen, full, "registry", s),
                // Vendor container key: check its children for the product.
                None if pub_n.len() >= 4 && kn == pub_n => {
                    if let Ok(k) = sw.open_subkey(&key_name) {
                        for child in k.enum_keys().flatten() {
                            if name_hits(&norm(&child), name_n, "")
                                .is_some()
                            {
                                push_rel(
                                    out,
                                    seen,
                                    format!("{}\\{}", full, child),
                                    "registry",
                                    "name_match",
                                );
                            }
                        }
                    }
                }
                None => {}
            }
        }
    }
}

#[cfg(not(windows))]
fn registry_relations(
    _name_n: &str,
    _pub_n: &str,
    _out: &mut Vec<AppRelation>,
    _seen: &mut HashSet<String>,
) {
}

/// Extracts path- and registry-like strings from an Inno Setup
/// `unins*.dat` log. The format is binary but its records store paths as
/// strings, so printable-run extraction (ASCII + UTF-16LE) yields the
/// exact install footprint the uninstaller would delete.
fn inno_log_strings(dat: &Path) -> Vec<String> {
    let data = match std::fs::read(dat) {
        Ok(d) => d,
        Err(_) => return Vec::new(),
    };
    let mut out = Vec::new();
    // ASCII runs.
    let mut cur = Vec::new();
    for &b in &data {
        if (0x20..0x7f).contains(&b) {
            cur.push(b);
        } else {
            if cur.len() >= 6 {
                out.push(String::from_utf8_lossy(&cur).to_string());
            }
            cur.clear();
        }
    }
    // UTF-16LE runs (char, 0x00 pairs).
    let mut cur16: Vec<u16> = Vec::new();
    let mut i = 0;
    while i + 1 < data.len() {
        let lo = data[i];
        let hi = data[i + 1];
        if hi == 0 && (0x20..0x7f).contains(&lo) {
            cur16.push(lo as u16);
            i += 2;
        } else {
            if cur16.len() >= 6 {
                out.push(String::from_utf16_lossy(&cur16));
            }
            cur16.clear();
            i += 1;
        }
    }
    out
}

/// Is `s` plausibly a filesystem path or a registry path?
fn pathish(s: &str) -> bool {
    let b = s.as_bytes();
    (s.len() > 4 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
        || s.starts_with("HKEY_")
        || {
            let u = s.to_uppercase();
            u.starts_with("HKLM\\") || u.starts_with("HKCU\\") || u.starts_with("HKCR\\")
        }
}

/// For a path found inside an installer log: reduce it to the top-level
/// folder under a known data zone (`...\AppData\Roaming\Foo` wins over
/// `...\AppData\Roaming\Foo\bar\baz`), so relations stay folder-level.
fn zone_head(path: &str) -> Option<(String, &'static str)> {
    let l = path.to_lowercase().replace('/', "\\");
    for (marker, kind) in [
        ("\\appdata\\roaming\\", "appdata"),
        ("\\appdata\\locallow\\", "appdata"),
        ("\\appdata\\local\\", "appdata"),
        ("\\programdata\\", "programdata"),
        ("\\documents\\", "documents"),
        ("\\saved games\\", "savedgames"),
        ("\\my games\\", "savedgames"),
    ] {
        if let Some(pos) = l.find(marker) {
            let rest = &l[pos + marker.len()..];
            let head = rest.split('\\').next()?;
            if head.is_empty() {
                return None;
            }
            let prefix_len = pos + marker.len() + head.len();
            return Some((path[..prefix_len].to_string(), kind));
        }
    }
    None
}

/// Inno uninstall logs inside/near the install dir: `unins000.dat`,
/// `unins001.dat`, `Uninstall\unins*.dat` etc.
fn inno_relations(
    install: &Path,
    out: &mut Vec<AppRelation>,
    seen: &mut HashSet<String>,
) {
    let mut dats = Vec::new();
    for dir in [install.to_path_buf(), install.join("Uninstall")] {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if n.starts_with("unins") && n.ends_with(".dat") {
                    dats.push(e.path());
                }
            }
        }
    }
    for dat in dats {
        for s in inno_log_strings(&dat) {
            if !pathish(&s) {
                continue;
            }
            if s.to_uppercase().starts_with("HK")
                || s.starts_with("HKEY_")
            {
                push_rel(out, seen, s, "registry", "inno_log");
            } else if let Some((head, kind)) = zone_head(&s) {
                // Skip paths inside the install dir itself - already
                // covered by the "install" relation.
                if !head
                    .to_lowercase()
                    .starts_with(&install.to_string_lossy().to_lowercase())
                {
                    push_rel(out, seen, head, kind, "inno_log");
                }
            }
        }
    }
}

/// All discoverable data belonging to `app` - used by the Details modal
/// and (later) by the uninstall-cleanup phase. Read-only probing.
pub fn app_relations(app: &InstalledApp) -> Vec<AppRelation> {
    let mut out: Vec<AppRelation> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    // Version/arch suffixes ("7-Zip 26.03 (x64)") never appear in
    // folder/key names - match on the base product name.
    let name_n = norm(&crate::uninstall::base_name(&app.name));
    let pub_n = app
        .publisher
        .as_deref()
        .map(norm)
        .unwrap_or_default();

    if let Some(loc) = &app.install_location {
        let p = PathBuf::from(loc.trim_end_matches(['\\', '/']));
        if p.is_dir() {
            push_rel(
                &mut out,
                &mut seen,
                p.to_string_lossy().to_string(),
                "install",
                "install_location",
            );
        }
    }

    for (zone, kind) in data_zones() {
        probe_zone(&zone, kind, &name_n, &pub_n, &mut out, &mut seen);
    }
    registry_relations(&name_n, &pub_n, &mut out, &mut seen);

    if let Some(loc) = &app.install_location {
        let p = PathBuf::from(loc.trim_end_matches(['\\', '/']));
        if p.is_dir() {
            inno_relations(&p, &mut out, &mut seen);
        }
    }

    out.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.path.cmp(&b.path)));
    out.truncate(60);
    out
}
