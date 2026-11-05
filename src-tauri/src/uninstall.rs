//! After-uninstall cleanup: find what the vendor uninstaller left behind
//! (folders + registry keys) and remove it safely, optionally keeping
//! chosen items (e.g. game saves) in a user-picked folder with an info
//! file describing where they came from.
//!
//! Safety:
//! - every path is re-validated here (never trust the UI list);
//! - RED/protected locations, zone roots and generic shared folders
//!   (`Microsoft`, `Google`, `Temp`, ...) are refused;
//! - folders go to the Recycle Bin, not permanent delete;
//! - registry keys are exported to a `.reg` backup before deletion and
//!   only `HKCU|HKLM\SOFTWARE\<Vendor>[\...]` / `...\Uninstall\<id>`
//!   keys are accepted.

use crate::types::InstalledApp;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Leftover {
    pub path: String,
    /// "folder" | "registry"
    pub kind: String,
    /// install | appdata | programdata | documents | savedgames | registry | uninstall_entry
    pub zone: String,
    pub source: String,
    pub size_bytes: u64,
    pub file_count: u64,
    /// Name matches the app strongly -> pre-checked in the dialog.
    pub strong: bool,
    /// Looks like saves / user documents (worth keeping).
    pub saves: bool,
    pub is_link: bool,
    pub link_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct CleanupReport {
    pub deleted: Vec<String>,
    pub kept: Vec<String>,
    pub keep_folder: Option<String>,
    pub reg_backup: Option<String>,
    pub errors: Vec<String>,
    /// Some items needed (and got) an administrator retry.
    #[serde(default)]
    pub elevated: bool,
    /// Safe Cleanup: bytes actually freed / left behind (files in use).
    #[serde(default)]
    pub freed_bytes: u64,
    #[serde(default)]
    pub skipped_bytes: u64,
    /// Safe Cleanup: what is left in each emptied folder (path, files, bytes).
    #[serde(default)]
    pub remaining: Vec<(String, u64, u64)>,
}

/// Folder/key names that are shared by many programs - never removed as
/// a "leftover" even when a weak name match points at them.
const GENERIC: &[&str] = &[
    "microsoft", "windows", "google", "apple", "intel", "amd", "nvidia",
    "nvidiacorporation", "packages", "temp", "tmp", "programs", "cache",
    "caches", "common", "commonfiles", "shared", "data", "local", "roaming",
    "locallow", "mozilla", "crashdumps", "d3dscache", "connecteddevicesplatform",
    "publishers", "classes", "policies", "wow6432node", "clients", "software",
    "mygames", "savedgames", "documents", "downloads", "desktop", "appdata",
    "programdata", "users", "public", "default", "steam", "valve", "epicgames",
    "gog", "goggalaxy", "ubisoft", "electronicarts", "ea", "origin",
    "unity", "unitytechnologies", "unrealengine", "epic", "java", "oracle",
    "adobe", "python", "node", "npm", "microsoftcorporation", "regedit",
    "registeredapplications", "applications", "systemcertificates", "vendor",
];

/// "7-Zip 26.03 (x64)" -> "7-Zip"; "Mindustry v145.1" -> "Mindustry";
/// "Foo, версия 1.0" -> "Foo". Version/arch noise breaks name matching.
pub fn base_name(name: &str) -> String {
    let cut = name
        .split(|c| c == '(' || c == ',' || c == '[')
        .next()
        .unwrap_or(name);
    let words: Vec<&str> = cut
        .split_whitespace()
        .filter(|w| {
            let l = w.to_lowercase();
            let digit_start = l.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false);
            let v_ver = l.starts_with('v')
                && l[1..].chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false);
            let has_dot_digit = digit_start && l.contains('.');
            !(v_ver
                || has_dot_digit
                || matches!(l.as_str(), "x64" | "x86" | "64-bit" | "32-bit" | "(x64)" | "(x86)" | "-" | "version"))
        })
        .collect();
    let s = words.join(" ");
    if s.trim().is_empty() {
        name.to_string()
    } else {
        s.trim().to_string()
    }
}

pub(crate) fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn last_seg(p: &str) -> &str {
    p.trim_end_matches(['\\', '/'])
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
}

fn is_generic(seg: &str) -> bool {
    let n = norm(seg);
    n.len() < 3 || GENERIC.contains(&n.as_str())
}

/// Zone roots: the profile itself, AppData\*, Documents, ProgramData...
fn is_zone_root(p: &Path) -> bool {
    let l = p
        .to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .to_lowercase()
        .replace('/', "\\");
    let segs: Vec<&str> = l.split('\\').filter(|s| !s.is_empty()).collect();
    // Drive root, or "C:\X" (Program Files, ProgramData, Users, Games...)
    if segs.len() <= 2 {
        return true;
    }
    // C:\Users\<name>[\AppData[\Local|Roaming|LocalLow]|\Documents|...]
    if segs.len() >= 2 && segs[1] == "users" {
        if segs.len() <= 3 {
            return true;
        }
        if segs[3] == "appdata" && segs.len() <= 5 {
            return true;
        }
        if segs.len() == 4 {
            return true; // Documents, Saved Games, Downloads ...
        }
        if segs.len() == 5 && segs[3] == "documents" && segs[4] == "my games" {
            return true;
        }
    }
    false
}

/// Can this folder be removed/moved as a leftover? Err = why not.
pub fn folder_allowed(p: &Path) -> Result<(), String> {
    if crate::classifier::is_protected_path(p) {
        return Err(format!("protected location: {}", p.display()));
    }
    if is_zone_root(p) {
        return Err(format!("refused (top-level folder): {}", p.display()));
    }
    if is_generic(last_seg(&p.to_string_lossy())) {
        return Err(format!("refused (shared folder name): {}", p.display()));
    }
    Ok(())
}

/// Accepts `HK..\SOFTWARE\<Vendor>[\..]` (vendor not generic) and the
/// app's own `...\CurrentVersion\Uninstall\<id>` entry.
pub fn reg_allowed(key: &str) -> Result<(), String> {
    let segs: Vec<&str> = key.split('\\').filter(|s| !s.is_empty()).collect();
    if segs.len() < 3 {
        return Err(format!("refused registry key: {}", key));
    }
    let hive = segs[0].to_uppercase();
    if hive != "HKCU" && hive != "HKLM" {
        return Err(format!("refused registry hive: {}", key));
    }
    if !segs[1].eq_ignore_ascii_case("software") {
        return Err(format!("refused registry key: {}", key));
    }
    let lower = key.to_lowercase();
    if let Some(pos) = lower.find("\\currentversion\\uninstall\\") {
        let rest = &lower[pos + "\\currentversion\\uninstall\\".len()..];
        if !rest.is_empty() && !rest.contains('\\') {
            return Ok(());
        }
        return Err(format!("refused registry key: {}", key));
    }
    let mut i = 2;
    if segs[i].eq_ignore_ascii_case("wow6432node") {
        i += 1;
    }
    if segs.len() <= i || is_generic(segs[i]) && segs.len() == i + 1 {
        return Err(format!("refused (shared registry key): {}", key));
    }
    if segs[i].eq_ignore_ascii_case("microsoft") || segs[i].eq_ignore_ascii_case("classes")
        || segs[i].eq_ignore_ascii_case("policies")
    {
        return Err(format!("refused (system registry key): {}", key));
    }
    Ok(())
}

fn strong_match(seg: &str, name_n: &str) -> bool {
    let s = norm(seg);
    if is_generic(seg) {
        return false;
    }
    name_n.len() >= 3 && (s == name_n || (s.len() >= 4 && s.contains(name_n)))
        // "Kena" for "Kena: Bridge of Spirits" (Unreal project names)
        || (s.len() >= 4 && name_n.starts_with(&s))
}

fn looks_like_saves(path: &str, zone: &str) -> bool {
    let l = path.to_lowercase();
    zone == "savedgames"
        || zone == "documents"
        || l.contains("\\locallow\\")
        || l.contains("save")
        || l.contains("\\my games\\")
        || l.contains("profiles")
}

fn reg_key_exists(key: &str) -> bool {
    hidden(Command::new("reg").args(["query", key]))
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// What is left of `app` right now. Call after the vendor uninstaller
/// finished (the app record is the one captured *before* uninstall).
pub fn leftovers(app: &InstalledApp) -> Vec<Leftover> {
    let name_n = norm(&base_name(&app.name));
    let mut out = Vec::new();
    for r in crate::related::app_relations(app) {
        if r.kind == "registry" {
            if reg_allowed(&r.path).is_err() || !reg_key_exists(&r.path) {
                continue;
            }
            out.push(Leftover {
                strong: strong_match(last_seg(&r.path), &name_n),
                saves: false,
                path: r.path,
                kind: "registry".into(),
                zone: "registry".into(),
                source: r.source,
                size_bytes: 0,
                file_count: 0,
                is_link: false,
                link_target: None,
            });
            continue;
        }
        let p = PathBuf::from(&r.path);
        if !p.exists() || folder_allowed(&p).is_err() {
            continue;
        }
        let is_link = crate::mover::is_link(&p);
        let link_target = if is_link {
            std::fs::read_link(&p)
                .ok()
                .map(|t| t.to_string_lossy().trim_start_matches(r"\\?\").to_string())
        } else {
            None
        };
        let measure = link_target.as_deref().map(PathBuf::from).unwrap_or(p.clone());
        let (files, bytes, _) = crate::mover::tree_stats(&measure);
        let strong = r.source == "install_location"
            || r.source == "inno_log"
            || strong_match(last_seg(&r.path), &name_n);
        out.push(Leftover {
            // A game's own folder in AppData/Documents is saves/config.
            saves: looks_like_saves(&r.path, &r.kind)
                || (app.is_game && r.kind != "install" && r.kind != "programdata"),
            path: r.path,
            kind: "folder".into(),
            zone: r.kind,
            source: r.source,
            size_bytes: bytes,
            file_count: files,
            strong,
            is_link,
            link_target,
        });
    }
    // The uninstall entry itself, when the uninstaller left it behind.
    if let Some(k) = app.registry_key.as_deref() {
        if reg_allowed(k).is_ok() && reg_key_exists(k) && !out.iter().any(|l| l.path == k) {
            out.push(Leftover {
                path: k.to_string(),
                kind: "registry".into(),
                zone: "uninstall_entry".into(),
                source: "registry_key".into(),
                size_bytes: 0,
                file_count: 0,
                strong: true,
                saves: false,
                is_link: false,
                link_target: None,
            });
        }
    }
    out
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// Sends folders to the Recycle Bin (one PowerShell process for all).
fn recycle(paths: &[PathBuf]) -> Vec<(PathBuf, Result<(), String>)> {
    if paths.is_empty() {
        return Vec::new();
    }
    let list = std::env::temp_dir().join(format!("dfm-recycle-{}.txt", std::process::id()));
    let body: String = paths
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("\n");
    if let Err(e) = std::fs::write(&list, body.as_bytes()) {
        return paths.iter().map(|p| (p.clone(), Err(e.to_string()))).collect();
    }
    let script = format!(
        "$ErrorActionPreference='Continue'; Add-Type -AssemblyName Microsoft.VisualBasic; \
         Get-Content -LiteralPath '{}' -Encoding UTF8 | ForEach-Object {{ \
           if (Test-Path -LiteralPath $_) {{ try {{ \
             [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($_, 'OnlyErrorDialogs', 'SendToRecycleBin') \
           }} catch {{ Write-Output (\"ERR`t\" + $_.Exception.Message) }} }} }}",
        list.to_string_lossy().replace('\'', "''")
    );
    let _ = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ]))
    .output();
    let _ = std::fs::remove_file(&list);
    paths
        .iter()
        .map(|p| {
            let r = if p.exists() {
                Err(format!("could not delete: {}", p.display()))
            } else {
                Ok(())
            };
            (p.clone(), r)
        })
        .collect()
}

/// PowerShell single-quoted literal.
fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Runs a PowerShell script elevated (one UAC prompt) and waits for it.
/// `Err` when the user declined the prompt or PowerShell failed to start.
pub fn run_elevated_ps(script: &str, wait: bool) -> Result<(), String> {
    let file = std::env::temp_dir().join(format!(
        "dfm-elevated-{}-{}.ps1",
        std::process::id(),
        chrono::Local::now().format("%H%M%S%3f")
    ));
    // UTF-8 BOM so Windows PowerShell 5 reads non-ASCII paths correctly.
    let mut body = vec![0xEF, 0xBB, 0xBF];
    body.extend_from_slice(script.as_bytes());
    std::fs::write(&file, body).map_err(|e| e.to_string())?;
    // Already running as administrator: no UAC prompt, run the script directly.
    if crate::admin::is_elevated() {
        dlog!("INFO", "admin", "elevated already - running script directly (wait={})", wait);
        let mut cmd = Command::new("powershell");
        hidden(cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(&file));
        let r = if wait {
            let o = cmd.output().map(|_| ()).map_err(|e| e.to_string());
            let _ = std::fs::remove_file(&file);
            o
        } else {
            cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
        };
        return r;
    }
    let launcher = format!(
        "$ErrorActionPreference='Stop'; try {{ Start-Process -FilePath powershell -Verb RunAs {} -WindowStyle Hidden \
         -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',{}) ; exit 0 }} catch {{ exit 5 }}",
        if wait { "-Wait" } else { "" },
        ps_quote(&format!("\"{}\"", file.display()))
    );
    let out = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &launcher,
    ]))
    .output()
    .map_err(|e| e.to_string());
    if wait {
        let _ = std::fs::remove_file(&file);
    }
    let out = out?;
    if out.status.success() {
        Ok(())
    } else {
        Err("administrator permission was not granted".to_string())
    }
}

fn reg_exists(key: &str) -> bool {
    hidden(Command::new("reg").args(["query", key]))
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Splits a registry command line into (exe, args).
pub fn split_command(raw: &str) -> Option<(String, String)> {
    let raw = raw.trim();
    if let Some(rest) = raw.strip_prefix('"') {
        let end = rest.find('"')?;
        return Some((rest[..end].to_string(), rest[end + 1..].trim().to_string()));
    }
    let low = raw.to_lowercase();
    if let Some(i) = low.find(".exe") {
        let end = i + 4;
        if raw.is_char_boundary(end) {
            return Some((raw[..end].trim().to_string(), raw[end..].trim().to_string()));
        }
    }
    match raw.split_once(' ') {
        Some((a, b)) => Some((a.to_string(), b.trim().to_string())),
        None => Some((raw.to_string(), String::new())),
    }
}

/// Builds an unattended uninstall command when the installer type is
/// known: registry `QuietUninstallString`, MSI (`/x {GUID} /qn`), Inno
/// Setup (`unins000.exe /VERYSILENT`), NSIS / electron-builder
/// (`Uninstall X.exe /S`). `None` = unknown installer, run it as recorded.
pub fn silent_command(uninstall: &str, quiet: Option<&str>) -> Option<(String, String)> {
    if let Some(q) = quiet.map(str::trim).filter(|q| !q.is_empty()) {
        return split_command(q);
    }
    let (exe, args) = split_command(uninstall)?;
    let name = Path::new(&exe)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if name == "msiexec.exe" || name == "msiexec" {
        let a = args.to_uppercase();
        let start = a.find('{')?;
        let end = a[start..].find('}')? + start;
        let guid = &args[start..=end];
        return Some(("msiexec.exe".into(), format!("/x {} /qn /norestart", guid)));
    }
    if name.starts_with("unins") && name.ends_with(".exe") && name.len() <= 13 {
        return Some((exe, format!("{} /VERYSILENT /SUPPRESSMSGBOXES /NORESTART", args).trim().to_string()));
    }
    if name.starts_with("uninstall") && name.ends_with(".exe") {
        // electron-builder / NSIS uninstallers ("Uninstall Foo.exe",
        // "uninstall.exe") accept /S.
        if args.to_uppercase().split_whitespace().any(|a| a == "/S") {
            return Some((exe, args));
        }
        return Some((exe, format!("{} /S", args).trim().to_string()));
    }
    None
}

/// Launches the vendor uninstaller. `silent` uses the unattended form when
/// the installer type is known; `elevate` runs it through UAC (per-machine
/// installs need admin rights - without them MSI/Inno silently fail).
pub fn launch_uninstaller(
    uninstall: &str,
    quiet: Option<&str>,
    silent: bool,
    elevate: bool,
) -> Result<bool, String> {
    let (exe, args, is_silent) = match silent.then(|| silent_command(uninstall, quiet)).flatten() {
        Some((e, a)) => (e, a, true),
        None => {
            let (e, a) = split_command(uninstall).ok_or("no uninstall command")?;
            (e, a, false)
        }
    };
    dlog!("INFO", "uninstall", "resolved exe={:?} args={:?} silent_form={}", exe, args, is_silent);
    let exe = expand_env(&exe);
    if elevate {
        let script = format!(
            "Start-Process -FilePath {} {} -Wait\r\nRemove-Item -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue",
            ps_quote(&exe),
            if args.is_empty() { String::new() } else { format!("-ArgumentList {}", ps_quote(&args)) }
        );
        run_elevated_ps(&script, false)?;
    } else {
        let mut c = Command::new(&exe);
        if !args.is_empty() {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.raw_arg(&args);
            }
            #[cfg(not(windows))]
            c.args(args.split_whitespace());
        }
        c.spawn().map_err(|e| format!("{}: {}", exe, e))?;
    }
    Ok(is_silent)
}

fn expand_env(s: &str) -> String {
    let mut out = s.to_string();
    for (k, v) in [("%windir%", std::env::var("WINDIR").unwrap_or_default()),
                   ("%systemroot%", std::env::var("SystemRoot").unwrap_or_default()),
                   ("%programfiles%", std::env::var("ProgramFiles").unwrap_or_default())] {
        if let Some(i) = out.to_lowercase().find(k) {
            out.replace_range(i..i + k.len(), &v);
        }
    }
    out
}

/// Second attempt for what failed without admin rights: registry keys
/// under HKLM and folders in Program Files / ProgramData. One UAC prompt
/// for the whole batch; returns the items that are really gone afterwards.
fn elevated_cleanup(keys: &[String], folders: &[PathBuf]) -> Result<(Vec<String>, Vec<PathBuf>), String> {
    if keys.is_empty() && folders.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    let mut script = String::from(
        "$ErrorActionPreference='Continue'\r\nAdd-Type -AssemblyName Microsoft.VisualBasic\r\n",
    );
    for k in keys {
        script.push_str(&format!("& reg.exe delete {} /f | Out-Null\r\n", ps_quote(k)));
    }
    for f in folders {
        let q = ps_quote(&f.to_string_lossy());
        script.push_str(&format!(
            "if (Test-Path -LiteralPath {q}) {{ try {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory({q}, 'OnlyErrorDialogs', 'SendToRecycleBin') }} catch {{ }} }}\r\n"
        ));
    }
    dlog!("INFO", "cleanup", "elevated retry keys={:?} folders={:?}", keys, folders);
    if let Err(e) = run_elevated_ps(&script, true) {
        dlog!("WARN", "cleanup", "elevation refused/failed: {}", e);
        return Err(e);
    }
    Ok((
        keys.iter().filter(|k| !reg_exists(k)).cloned().collect(),
        folders.iter().filter(|f| !f.exists()).cloned().collect(),
    ))
}

fn reg_export(key: &str, file: &Path) -> Result<(), String> {
    let out = hidden(Command::new("reg").args([
        "export",
        key,
        &file.to_string_lossy(),
        "/y",
    ]))
    .output()
    .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("reg export {}: {}", key, String::from_utf8_lossy(&out.stderr).trim()))
    }
}

fn reg_delete(key: &str) -> Result<(), String> {
    let out = hidden(Command::new("reg").args(["delete", key, "/f"]))
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "reg delete {}: {}",
            key,
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

pub fn safe_file_name(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let t = cleaned.trim().trim_end_matches('.').to_string();
    if t.is_empty() { "app".to_string() } else { t.chars().take(80).collect() }
}

fn unique(p: PathBuf) -> PathBuf {
    if !p.exists() {
        return p;
    }
    for i in 2..1000 {
        let c = PathBuf::from(format!("{} ({})", p.to_string_lossy(), i));
        if !c.exists() {
            return c;
        }
    }
    p
}

/// Moves a directory (rename on the same volume, verified copy otherwise).
pub fn move_dir(src: &Path, dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if std::fs::rename(src, dest).is_ok() {
        return Ok(());
    }
    crate::mover::robocopy_pub(src, dest)?;
    let (f1, b1, _) = crate::mover::tree_stats(src);
    let (f2, b2, _) = crate::mover::tree_stats(dest);
    if f1 != f2 || b1 != b2 {
        let _ = std::fs::remove_dir_all(dest);
        return Err(format!("copy verification failed for {}", src.display()));
    }
    std::fs::remove_dir_all(src).map_err(|e| {
        format!("copied, but could not remove original {}: {}", src.display(), e)
    })
}

fn now_str() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()
}

/// Removes `delete` items and moves `keep` items to
/// `<keep_root>\<App name>\...` with an `info.txt` describing them.
pub fn apply(
    app: &InstalledApp,
    delete: &[Leftover],
    keep: &[Leftover],
    keep_root: Option<&Path>,
    backup_dir: &Path,
) -> CleanupReport {
    let mut rep = CleanupReport::default();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    // Folder/file names use the version-less product name; the full name
    // and version are written into the info file.
    let app_file = safe_file_name(&base_name(&app.name));

    // ---- keep first (so nothing chosen for keeping is lost) ----
    if !keep.is_empty() {
        match keep_root {
            None => rep.errors.push("no folder chosen for kept items".into()),
            Some(root) => {
                let dest = unique(root.join(&app_file));
                if let Err(e) = std::fs::create_dir_all(&dest) {
                    rep.errors.push(format!("cannot create {}: {}", dest.display(), e));
                } else {
                    let mut lines: Vec<String> = Vec::new();
                    for k in keep {
                        if k.kind == "registry" {
                            if reg_allowed(&k.path).is_err() {
                                continue;
                            }
                            let f = unique(dest.join(format!("{}.reg", safe_file_name(last_seg(&k.path)))));
                            match reg_export(&k.path, &f) {
                                Ok(()) => {
                                    lines.push(format!("{}\r\n    -> {}", k.path, f.display()));
                                    rep.kept.push(k.path.clone());
                                }
                                Err(e) => rep.errors.push(e),
                            }
                            continue;
                        }
                        let src = PathBuf::from(&k.path);
                        if let Err(e) = folder_allowed(&src) {
                            rep.errors.push(e);
                            continue;
                        }
                        // A DFM junction: move the real data, then drop the link.
                        let real = k.link_target.as_deref().map(PathBuf::from).unwrap_or(src.clone());
                        // "Roaming - Foo", "Saved Games - Foo": origin stays visible
                        // and same-named folders from different zones never clash.
                        let parent = Path::new(&k.path)
                            .parent()
                            .map(|p| last_seg(&p.to_string_lossy()).to_string())
                            .unwrap_or_default();
                        let label = if parent.is_empty() {
                            last_seg(&k.path).to_string()
                        } else {
                            format!("{} - {}", parent, last_seg(&k.path))
                        };
                        let target = unique(dest.join(safe_file_name(&label)));
                        match move_dir(&real, &target) {
                            Ok(()) => {
                                if k.is_link {
                                    let _ = std::fs::remove_dir(&src);
                                }
                                lines.push(format!("{}\r\n    -> {}", k.path, target.display()));
                                rep.kept.push(k.path.clone());
                            }
                            Err(e) => rep.errors.push(e),
                        }
                    }
                    let info = format!(
                        "Data&Files Magic - kept data\r\n\
                         ==============================\r\n\
                         Name:      {}\r\n\
                         Version:   {}\r\n\
                         Publisher: {}\r\n\
                         Installed: {}\r\n\
                         Kept on:   {}\r\n\
                         \r\n\
                         Original locations -> saved as:\r\n{}\r\n\
                         \r\n\
                         To restore: copy each folder back to its original location\r\n\
                         (create missing parent folders), or double-click a .reg file.\r\n",
                        app.name,
                        app.version.as_deref().unwrap_or("unknown"),
                        app.publisher.as_deref().unwrap_or("-"),
                        app.install_location.as_deref().unwrap_or("-"),
                        now_str(),
                        lines.iter().map(|l| format!("  {}", l)).collect::<Vec<_>>().join("\r\n"),
                    );
                    let _ = std::fs::write(dest.join(format!("{} - info.txt", app_file)), info);
                    rep.keep_folder = Some(dest.to_string_lossy().to_string());
                }
            }
        }
    }

    // Items that failed without admin rights get one elevated retry.
    let mut failed_keys: Vec<(String, String)> = Vec::new();
    let mut failed_dirs: Vec<(PathBuf, String)> = Vec::new();

    // ---- registry: backup everything that will be deleted ----
    let regs: Vec<&Leftover> = delete
        .iter()
        .filter(|l| l.kind == "registry" && reg_allowed(&l.path).is_ok())
        .collect();
    if !regs.is_empty() {
        let _ = std::fs::create_dir_all(backup_dir);
        let mut combined = String::new();
        let mut ok_keys = Vec::new();
        for (i, l) in regs.iter().enumerate() {
            let f = backup_dir.join(format!("{}-{}-{}.reg", app_file, stamp, i));
            match reg_export(&l.path, &f) {
                Ok(()) => {
                    // reg export writes UTF-16; keep individual files.
                    combined.push_str(&format!("{}\r\n", f.display()));
                    ok_keys.push(*l);
                }
                Err(e) => rep.errors.push(format!("{} (not deleted - backup failed)", e)),
            }
        }
        for l in ok_keys {
            match reg_delete(&l.path) {
                Ok(()) => rep.deleted.push(l.path.clone()),
                Err(e) => failed_keys.push((l.path.clone(), e)),
            }
        }
        rep.reg_backup = Some(backup_dir.to_string_lossy().to_string());
    }

    // ---- folders: Recycle Bin ----
    let mut to_recycle = Vec::new();
    for l in delete.iter().filter(|l| l.kind == "folder") {
        let p = PathBuf::from(&l.path);
        if let Err(e) = folder_allowed(&p) {
            rep.errors.push(e);
            continue;
        }
        if l.is_link {
            // Remove the junction itself (only the link), then the data.
            if let Some(t) = &l.link_target {
                let tp = PathBuf::from(t);
                if folder_allowed(&tp).is_ok() {
                    to_recycle.push(tp);
                }
            }
            if let Err(e) = std::fs::remove_dir(&p) {
                rep.errors.push(format!("could not remove link {}: {}", p.display(), e));
                continue;
            }
            rep.deleted.push(l.path.clone());
            continue;
        }
        to_recycle.push(p);
    }
    for (p, r) in recycle(&to_recycle) {
        match r {
            Ok(()) => {
                let s = p.to_string_lossy().to_string();
                if !rep.deleted.contains(&s) {
                    rep.deleted.push(s);
                }
            }
            Err(e) => failed_dirs.push((p, e)),
        }
    }

    if !failed_keys.is_empty() || !failed_dirs.is_empty() {
        let keys: Vec<String> = failed_keys.iter().map(|(k, _)| k.clone()).collect();
        let dirs: Vec<PathBuf> = failed_dirs.iter().map(|(d, _)| d.clone()).collect();
        match elevated_cleanup(&keys, &dirs) {
            Ok((gone_keys, gone_dirs)) => {
                rep.elevated = true;
                for (k, e) in failed_keys {
                    if gone_keys.contains(&k) {
                        rep.deleted.push(k);
                    } else {
                        rep.errors.push(e);
                    }
                }
                for (d, e) in failed_dirs {
                    if gone_dirs.contains(&d) {
                        rep.deleted.push(d.to_string_lossy().to_string());
                    } else {
                        rep.errors.push(e);
                    }
                }
            }
            Err(why) => {
                for (_, e) in failed_keys.into_iter().chain(
                    failed_dirs.into_iter().map(|(d, e)| (d.to_string_lossy().to_string(), e)),
                ) {
                    rep.errors.push(format!("{} ({})", e, why));
                }
            }
        }
    }
    dlog!("INFO", "cleanup", "app={:?} deleted={:?} kept={:?} errors={:?} elevated={}", app.name, rep.deleted, rep.kept, rep.errors, rep.elevated);
    rep
}

/// Safe Cleanup: empties GREEN folders (temp, caches, crash dumps,
/// shader caches) - the folder itself stays, its contents go to the
/// Recycle Bin. Files in use are skipped. Every path is re-classified here;
/// anything not GREEN, protected or a link is refused.
pub fn empty_green_dirs(paths: &[String]) -> CleanupReport {
    let mut rep = CleanupReport::default();
    let mut ok_dirs: Vec<PathBuf> = Vec::new();
    for raw in paths {
        let p = PathBuf::from(raw.trim_end_matches(['\\', '/']));
        let name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let c = crate::classifier::classify(&p, &name);
        if c.risk != crate::classifier::Risk::Green
            || crate::classifier::is_protected_path(&p)
            || crate::mover::is_link(&p)
            || !p.is_dir()
        {
            rep.errors.push(format!("refused (not a safe cleanup folder): {}", p.display()));
            continue;
        }
        ok_dirs.push(p);
    }
    if ok_dirs.is_empty() {
        return rep;
    }
    let list = std::env::temp_dir().join(format!("dfm-empty-{}.txt", std::process::id()));
    let body = ok_dirs
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("\n");
    if let Err(e) = std::fs::write(&list, body.as_bytes()) {
        rep.errors.push(e.to_string());
        return rep;
    }
    let script = format!(
        "$ErrorActionPreference='SilentlyContinue'; Add-Type -AssemblyName Microsoft.VisualBasic; \
         Get-Content -LiteralPath {} -Encoding UTF8 | ForEach-Object {{ $d=[string]$_; \
           Get-ChildItem -LiteralPath $d -Force | ForEach-Object {{ try {{ \
             if ($_.PSIsContainer) {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($_.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }} \
             else {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($_.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }} \
           }} catch {{ }} }} }}",
        ps_quote(&list.to_string_lossy())
    );
    let before: Vec<u64> = ok_dirs.iter().map(|d| crate::mover::tree_stats(d).1).collect();
    let _ = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ]))
    .output();
    let _ = std::fs::remove_file(&list);
    for (d, b) in ok_dirs.iter().zip(before) {
        let (files_left, after, _) = crate::mover::tree_stats(d);
        rep.remaining.push((d.to_string_lossy().to_string(), files_left, after));
        rep.freed_bytes += b.saturating_sub(after);
        rep.deleted.push(d.to_string_lossy().to_string());
        if after > 0 {
            rep.skipped_bytes += after;
        }
    }
    rep
}

/// `QuietUninstallString` of an uninstall registry entry
/// (`HKLM\SOFTWARE\...\Uninstall\{id}`), when the vendor recorded one.
pub fn quiet_uninstall_string(registry_key: &str) -> Option<String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        let (hive, rest) = registry_key.split_once('\\')?;
        let root = match hive.to_uppercase().as_str() {
            "HKLM" | "HKEY_LOCAL_MACHINE" => winreg::RegKey::predef(HKEY_LOCAL_MACHINE),
            "HKCU" | "HKEY_CURRENT_USER" => winreg::RegKey::predef(HKEY_CURRENT_USER),
            _ => return None,
        };
        let k = root.open_subkey(rest).ok()?;
        k.get_value::<String, _>("QuietUninstallString")
            .ok()
            .filter(|s| !s.trim().is_empty())
    }
    #[cfg(not(windows))]
    {
        let _ = registry_key;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silent_forms() {
        assert_eq!(
            silent_command("MsiExec.exe /I{285FFC48-F0BE-425E-9496-8F5E267BC34D}", None),
            Some(("msiexec.exe".into(), "/x {285FFC48-F0BE-425E-9496-8F5E267BC34D} /qn /norestart".into()))
        );
        assert_eq!(
            silent_command(r#""X:\Apps\OllamaApp\unins000.exe""#, None),
            Some((r"X:\Apps\OllamaApp\unins000.exe".into(), "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART".into()))
        );
        assert_eq!(
            silent_command(r#""X:\A\Uninstall Prometheus.exe" /currentuser"#, Some(r#""X:\A\Uninstall Prometheus.exe" /currentuser /S"#)),
            Some((r"X:\A\Uninstall Prometheus.exe".into(), "/currentuser /S".into()))
        );
        assert_eq!(silent_command(r#""C:\P\setup.exe" --uninstall"#, None), None);
    }

    #[test]
    fn refuses_roots_and_shared() {
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\AppData\Roaming")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\Documents")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\AppData\Local\Microsoft")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\Documents\My Games")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Program Files")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Windows\System32\foo")).is_err());
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\AppData\Roaming\Hollow Knight")).is_ok());
        assert!(folder_allowed(Path::new(r"C:\Users\Jan\Documents\My Games\Skyrim")).is_ok());
    }

    #[test]
    fn base_names() {
        assert_eq!(base_name("7-Zip 26.03 (x64)"), "7-Zip");
        assert_eq!(base_name("Mindustry v145.1"), "Mindustry");
        assert_eq!(base_name("Uncharted Legacy of Thieves Collection, версия 1.0"), "Uncharted Legacy of Thieves Collection");
        assert_eq!(base_name("Bionic 1.1.1+5"), "Bionic");
        assert_eq!(base_name("Fallout 4"), "Fallout 4");
    }

    #[test]
    fn registry_rules() {
        assert!(reg_allowed(r"HKCU\SOFTWARE\Team Cherry\Hollow Knight").is_ok());
        assert!(reg_allowed(r"HKCU\SOFTWARE\Microsoft").is_err());
        assert!(reg_allowed(r"HKCU\SOFTWARE\Microsoft\Office").is_err());
        assert!(reg_allowed(r"HKLM\SYSTEM\CurrentControlSet").is_err());
        assert!(reg_allowed(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Foo_is1"
        )
        .is_ok());
        assert!(reg_allowed(r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall").is_err());
        assert!(reg_allowed(r"HKCU\SOFTWARE\Valve").is_err());
    }

    #[test]
    fn keep_moves_with_info() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src").join("a").join("b").join("SaveData");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("slot1.sav"), b"hello").unwrap();
        let app = InstalledApp {
            name: "Cool: Game".into(),
            publisher: Some("Pub".into()),
            version: Some("1.2.3".into()),
            install_location: None,
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "desktop".into(),
            note: None,
            is_game: true,
            is_new: false,
            first_seen_at: None,
        };
        let l = Leftover {
            path: src.to_string_lossy().to_string(),
            kind: "folder".into(),
            zone: "appdata".into(),
            source: "name_match".into(),
            size_bytes: 5,
            file_count: 1,
            strong: true,
            saves: true,
            is_link: false,
            link_target: None,
        };
        let keep_root = tmp.path().join("keep");
        let rep = apply(&app, &[], &[l], Some(&keep_root), &tmp.path().join("bk"));
        assert!(rep.errors.is_empty(), "{:?}", rep.errors);
        let dest = keep_root.join("Cool_ Game");
        assert!(dest.join("b - SaveData").join("slot1.sav").exists());
        let info = std::fs::read_to_string(dest.join("Cool_ Game - info.txt")).unwrap();
        assert!(info.contains("1.2.3"));
        assert!(!src.exists());
    }
}
