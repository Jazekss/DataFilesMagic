//! Local, offline identification of portable/unregistered folders.
//!
//! Reads metadata that already lives inside the folder itself - exe
//! VERSIONINFO (ProductName / CompanyName), `steam_appid.txt` + local
//! `appmanifest_*.acf`, `package.json`, `*.uproject` and Unity `*_Data`
//! markers - so most folders can be named without any network access.

use crate::classifier::classify;
use std::path::{Path, PathBuf};

#[derive(serde::Serialize)]
pub struct FolderIdentity {
    pub path: String,
    /// Identified product name (falls back to folder name on the UI side).
    pub product_name: Option<String>,
    pub publisher: Option<String>,
    /// "game" | "app"
    pub kind: String,
    /// 0-100 rough confidence of the identification.
    pub confidence: u8,
    /// Which evidence produced the name: version-info | steam | manifest | markers | none.
    pub via: String,
    /// File name of the most plausible main executable, if the folder
    /// contains programs. Helpers (uninstallers, crash reporters,
    /// anticheat stubs, updaters...) are excluded from this pick.
    #[serde(default)]
    pub main_exe: Option<String>,
    /// Secondary executables found next to the main exe - useful when
    /// showing the user what else the folder ships.
    #[serde(default)]
    pub aux_exes: Vec<String>,
}

pub fn identify_folders(paths: &[String]) -> Vec<FolderIdentity> {
    paths.iter().map(|p| identify_folder(Path::new(p))).collect()
}

fn identify_folder(dir: &Path) -> FolderIdentity {
    let mut id = FolderIdentity {
        path: dir.to_string_lossy().to_string(),
        product_name: None,
        publisher: None,
        kind: "app".to_string(),
        confidence: 0,
        via: "none".to_string(),
        main_exe: None,
        aux_exes: Vec::new(),
    };
    let name = dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let c = classify(dir, &name);

    let mut exes: Vec<PathBuf> = Vec::new();
    let mut steam_id: Option<String> = None;
    let mut pkg: Option<serde_json::Value> = None;
    let mut uproject: Option<String> = None;
    let mut unity_data = false;
    let mut has_uninstaller = false;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let fname = e.file_name().to_string_lossy().to_lowercase();
            match e.file_type() {
                Ok(ft) if ft.is_symlink() => continue,
                Ok(ft) if ft.is_dir() => {
                    if fname.ends_with("_data") {
                        unity_data = true;
                    }
                }
                Ok(ft) if ft.is_file() => {
                    if fname.ends_with(".exe") || fname.ends_with(".dll") {
                        if fname.starts_with("unins") || fname == "uninstall.exe" {
                            has_uninstaller = true;
                        }
                        exes.push(e.path());
                    } else if fname == "steam_appid.txt" {
                        steam_id = std::fs::read_to_string(e.path())
                            .ok()
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty());
                    } else if fname == "package.json" {
                        pkg = std::fs::read_to_string(e.path())
                            .ok()
                            .and_then(|s| serde_json::from_str(&s).ok());
                    } else if fname.ends_with(".uproject") {
                        uproject = e
                            .path()
                            .file_stem()
                            .map(|s| s.to_string_lossy().to_string());
                    }
                }
                _ => {}
            }
            if exes.len() > 30 {
                break;
            }
        }
    }

    // Unity/Unreal save data lives under LocalLow - a folder inside it is
    // very likely a game's data.
    let in_locallow = dir
        .to_string_lossy()
        .to_lowercase()
        .contains("\\appdata\\locallow\\");
    let game_markers = steam_id.is_some()
        || uproject.is_some()
        || unity_data
        || in_locallow
        || c.detected_type.contains("game");
    id.kind = if game_markers { "game" } else { "app" }.to_string();

    // An Inno/NSIS uninstaller means this is an installed app's own
    // folder - decent evidence even when version info is missing.
    if has_uninstaller && id.confidence < 45 {
        id.confidence = 45;
        if id.via == "none" {
            id.via = "uninstaller".to_string();
        }
    }

    // 1. Steam: name comes from the local appmanifest when available.
    if let Some(appid) = &steam_id {
        id.via = "steam".to_string();
        id.publisher = Some("Steam".to_string());
        if let Some(n) = steam_manifest_name(dir, appid) {
            id.product_name = Some(n);
            id.confidence = 92;
        } else {
            id.product_name = Some(format!("Steam app {}", appid));
            id.confidence = 55;
        }
    }

    // 2. Unreal project file name is the product name.
    if id.product_name.is_none() {
        if let Some(n) = uproject {
            id.via = "manifest".to_string();
            id.product_name = Some(n);
            id.confidence = 80;
        }
    }

    // 3. package.json productName/name (+ author as publisher).
    if id.product_name.is_none() {
        if let Some(v) = &pkg {
            let product = v["productName"].as_str().or_else(|| v["name"].as_str());
            if let Some(p) = product.filter(|s| !s.is_empty()) {
                id.via = "manifest".to_string();
                id.product_name = Some(p.to_string());
                id.confidence = 75;
            }
            let author = match &v["author"] {
                serde_json::Value::String(s) => Some(s.clone()),
                serde_json::Value::Object(o) => {
                    o["name"].as_str().map(|s| s.to_string())
                }
                _ => None,
            };
            if id.publisher.is_none() {
                id.publisher = author.filter(|s| !s.is_empty());
            }
        }
    }

    // Main exe vs helpers: the entry point usually mirrors the folder
    //    name and is not a known auxiliary binary (crash reporter,
    //    anticheat stub, uninstaller, updater...).
    {
        let pick = pick_main_exe(dir);
        let mut helper_names = Vec::new();
        if let Some(pk) = &pick {
            id.main_exe = pk
                .path
                .file_name()
                .map(|n| n.to_string_lossy().to_string());
        }
        for e in &exes {
            let is_exe = e
                .extension()
                .and_then(|x| x.to_str())
                .map(|s| s.eq_ignore_ascii_case("exe"))
                .unwrap_or(false);
            if !is_exe {
                continue;
            }
            let stem = norm(
                &e.file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default(),
            );
            if HELPER_EXE_HARD.iter().any(|p| stem.contains(p))
                && pick.as_ref().map(|pk| pk.path != *e).unwrap_or(true)
            {
                helper_names.push(
                    e.file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default(),
                );
            }
        }
        id.aux_exes = helper_names;
        // Read VERSIONINFO of the main exe first - it is the most
        // reliable offline product-name source.
        if let Some(pk) = &pick {
            if let Some((prod, comp)) = version_info(&pk.path) {
                if id.product_name.is_none() && !prod.is_empty() {
                    id.via = "version-info".to_string();
                    id.product_name = Some(prod);
                    if id.confidence < 85 {
                        id.confidence = 85;
                    }
                }
                if id.publisher.is_none() && !comp.is_empty() {
                    id.publisher = Some(comp);
                }
            }
        }
    }

    // 4. exe VERSIONINFO - the most reliable offline source. Exes whose
    //    stem resembles the folder name are tried first.
    if id.product_name.is_none() || id.publisher.is_none() {
        let fold = norm(&name);
        exes.sort_by_key(|e| {
            let stem = norm(
                &e.file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default(),
            );
            !(fold.contains(&stem) || stem.contains(&fold)) as u8
        });
        for exe in exes.iter().take(10) {
            if let Some((prod, comp)) = version_info(exe) {
                if id.product_name.is_none() && !prod.is_empty() {
                    id.via = "version-info".to_string();
                    id.product_name = Some(prod);
                    if id.confidence < 85 {
                        id.confidence = 85;
                    }
                }
                if id.publisher.is_none() && !comp.is_empty() {
                    id.publisher = Some(comp);
                }
                if id.product_name.is_some() && id.publisher.is_some() {
                    break;
                }
            }
        }
    }

    id
}

/// `steamapps\common\<Game>` -> `steamapps\appmanifest_<id>.acf` "name".
fn steam_manifest_name(dir: &Path, appid: &str) -> Option<String> {
    let steamapps = dir.parent()?.parent()?;
    let manifest = steamapps.join(format!("appmanifest_{}.acf", appid));
    let text = std::fs::read_to_string(manifest).ok()?;
    for line in text.lines() {
        if line.trim_start().starts_with("\"name\"") {
            // ACF line:  "name"		"Half-Life 2"
            let parts: Vec<&str> = line.split('"').collect();
            if parts.len() >= 4 {
                return Some(parts[3].to_string());
            }
        }
    }
    None
}

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Reads ProductName/FileDescription + CompanyName from exe/dll
/// VERSIONINFO. `pub(crate)` so the ownership enrichment can use it as a
/// last-resort fallback for otherwise unowned folders.
#[cfg(windows)]
pub(crate) fn version_info(path: &Path) -> Option<(String, String)> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let mut handle = 0u32;
        let size = GetFileVersionInfoSizeW(wide.as_ptr(), &mut handle);
        if size == 0 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        if GetFileVersionInfoW(wide.as_ptr(), handle, size, buf.as_mut_ptr() as *mut c_void) == 0 {
            return None;
        }
        let query = |sub: &[u16]| -> Option<(*mut c_void, u32)> {
            let mut ptr: *mut c_void = std::ptr::null_mut();
            let mut len = 0u32;
            if VerQueryValueW(buf.as_ptr() as *const c_void, sub.as_ptr(), &mut ptr, &mut len) == 0
                || ptr.is_null()
                || len == 0
            {
                None
            } else {
                Some((ptr, len))
            }
        };
        let trans_q: Vec<u16> = "\\VarFileInfo\\Translation\0".encode_utf16().collect();
        // LOWORD = language id, HIWORD = code page.
        let mut langs: Vec<(u16, u16)> = Vec::new();
        if let Some((p, len)) = query(&trans_q) {
            let dwords = std::slice::from_raw_parts(p as *const u32, (len / 4) as usize);
            langs.extend(
                dwords
                    .iter()
                    .map(|&d| ((d & 0xffff) as u16, (d >> 16) as u16)),
            );
        }
        langs.push((0x0409, 0x04b0));
        let get = |field: &str| -> Option<String> {
            for (l, cp) in &langs {
                let sub = format!("\\StringFileInfo\\{:04x}{:04x}\\{}", l, cp, field);
                let q: Vec<u16> = sub.encode_utf16().chain(std::iter::once(0)).collect();
                if let Some((p, len)) = query(&q) {
                    let slice = std::slice::from_raw_parts(p as *const u16, len as usize);
                    let v = String::from_utf16_lossy(slice)
                        .trim_matches('\0')
                        .trim()
                        .to_string();
                    if !v.is_empty() {
                        return Some(v);
                    }
                }
            }
            None
        };
        let prod = get("ProductName")
            .or_else(|| get("FileDescription"))
            .unwrap_or_default();
        let comp = get("CompanyName").unwrap_or_default();
        // Lazy-vendor placeholders carry no information - drop them so
        // they never surface as a folder's product name or publisher.
        let is_placeholder = |v: &str| {
            let l = v.trim().to_lowercase();
            l.starts_with("todo:") || l.contains("<product name") || l.contains("<company")
        };
        let prod = if is_placeholder(&prod) { String::new() } else { prod };
        let comp = if is_placeholder(&comp) { String::new() } else { comp };
        if prod.is_empty() && comp.is_empty() {
            None
        } else {
            Some((prod, comp))
        }
    }
}

#[cfg(not(windows))]
pub(crate) fn version_info(_path: &Path) -> Option<(String, String)> {
    None
}

/// Hard disqualifiers: an exe whose normalized stem contains one of
/// these is almost never the product's entry point - it is an
/// uninstaller, setup stub, crash reporter, anticheat bootstrapper,
/// redistributable installer or a service/watchdog binary.
/// Stems are normalized to lowercase alphanumerics before matching, so
/// "unins000.exe" -> "unins000" still contains "unins".
const HELPER_EXE_HARD: &[&str] = &[
    "unins",
    "uninstall",
    "setup",
    "installer",
    "crash",
    "reporter",
    "crashhandler",
    "dump",
    "sentry",
    "bugreport",
    "easyanticheat",
    "eac",
    "battleye",
    "anticheat",
    "vanguard",
    "vgc",
    "vgtray",
    "ricochet",
    "punkbuster",
    "faceit",
    "redist",
    "vcredist",
    "dxsetup",
    "prereq",
    "prerequisite",
    "watchdog",
    "bootstrapper",
    "broker",
    "subprocess",
    "browsersubprocess",
    "elevate",
    "prunsrv",
];

/// Soft penalties: these often ARE helper tools but in some products the
/// real entry point shares the vocabulary (e.g. an app named
/// "Launcher"). A matching folder/product name can still outscore them.
const HELPER_EXE_SOFT: &[&str] = &[
    "update",
    "updater",
    "patcher",
    "repair",
    "service",
    "svc",
    "daemon",
    "helper",
    "agent",
    "launcher",
    "console",
    "host",
    "monitor",
    "stub",
    "wrapper",
    "diagnostics",
    "benchmark",
    "unins",
];

/// Generic subdirectory names that are components, not product roots:
/// `Program Files\Foo\bin` may hold the app's real exe but the install
/// root is the parent, so a lone exe here must not mark it portable.
const GENERIC_FOLDERS: &[&str] = &[
    "bin",
    "bins",
    "lib",
    "libs",
    "tools",
    "common",
    "redist",
    "redistributable",
    "data",
    "engine",
    "support",
    "thirdparty",
    "x64",
    "x86",
    "win64",
    "win32",
    "amd64",
    "release",
    "plugins",
    "modules",
    "runtime",
    "resources",
    "app",
    "apps",
];

/// Score for "is this exe the product's entry point". Positive = likely
/// main executable; <= 0 = helper/no evidence.
fn exe_score(stem: &str, fold: &str, size: u64) -> i32 {
    let sn = norm(stem);
    let fnm = norm(fold);
    let mut s = 0i32;
    if HELPER_EXE_HARD.iter().any(|p| sn.contains(p)) {
        s -= 80;
    } else if HELPER_EXE_SOFT.iter().any(|p| sn.contains(p)) {
        s -= 30;
    }
    if !fnm.is_empty() {
        if sn == fnm {
            s += 60;
        } else if fnm.len() >= 4 && sn.contains(&fnm) {
            s += 35;
        } else if sn.len() >= 4 && fnm.contains(&sn) {
            s += 30;
        } else if fnm.len() >= 5 && sn.starts_with(&fnm[..5]) {
            s += 15;
        }
    }
    // A lone, unrelated-looking exe is still weak evidence for portable
    // tools shipped as a single small binary.
    if s == 0 {
        s += 5;
    }
    // Real product binaries tend to be the largest exe in the folder;
    // tiny ones are usually stubs/launchers.
    if size >= 30 * 1024 * 1024 {
        s += 15;
    } else if size >= 3 * 1024 * 1024 {
        s += 10;
    } else if size < 150 * 1024 {
        s -= 15;
    }
    s
}

/// The winning exe candidate: path, stem and its score.
pub(crate) struct ExePick {
    pub path: PathBuf,
    pub score: i32,
}

/// Picks the most plausible main executable directly inside `dir`.
/// `None` when the folder has no positive-scoring exe - e.g. a support
/// directory holding only crash reporters/updaters. `pub(crate)` so the
/// scanner's marker detection can reuse the same heuristic instead of
/// treating "any .exe" as a portable-app signal.
pub(crate) fn pick_main_exe(dir: &Path) -> Option<ExePick> {
    let fold = dir.file_name()?.to_string_lossy().to_string();
    let rd = std::fs::read_dir(dir).ok()?;
    // Inside generic component dirs (bin, tools, redist...) only a strong
    // name match counts - "any exe" here is just another helper.
    let fold_norm = norm(&fold);
    let min_score: i32 = if GENERIC_FOLDERS.contains(&fold_norm.as_str()) {
        40
    } else {
        1
    };
    let mut best: Option<ExePick> = None;
    for e in rd.flatten().take(300) {
        if !e.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let p = e.path();
        let is_exe = p
            .extension()
            .and_then(|x| x.to_str())
            .map(|s| s.eq_ignore_ascii_case("exe"))
            .unwrap_or(false);
        if !is_exe {
            continue;
        }
        let stem = p
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        let score = exe_score(&stem, &fold, size);
        if score < min_score {
            continue;
        }
        if best.as_ref().map(|b| score > b.score).unwrap_or(true) {
            best = Some(ExePick { path: p, score });
        }
    }
    best
}
