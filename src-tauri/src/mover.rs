//! Safe "move to another drive + leave a junction" implementation.
//!
//! Order of operations (every step can be rolled back):
//! 1. Validate: real directory, not protected, not already a link, no
//!    junctions/symlinks inside, target on a different drive.
//! 2. Lock test: rename `X` -> `X.dfm-moving`. Windows refuses to rename a
//!    folder while a program holds files open in it, so a running app is
//!    detected *before* anything is copied.
//! 3. Copy with robocopy to the mirrored destination path.
//! 4. Verify file count + total bytes match.
//! 5. Create the junction `X` -> destination.
//! 6. Delete `X.dfm-moving` (a failure here is not fatal - the app keeps
//!    working, the leftover is reported to the user).
//!
//! Destination layout mirrors the original structure:
//! - primary user:  `<target>\AppData\Local\Foo`, `<target>\Documents\Bar`
//! - other users:   `<target>\Users\<name>\AppData\Local\Foo`
//! - outside profiles: `<target>\ProgramData\Foo` (drive letter stripped)

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

pub const MOVING_SUFFIX: &str = ".dfm-moving";
pub const RESTORING_SUFFIX: &str = ".dfm-restoring";

#[derive(Debug, Clone, Serialize)]
pub struct MovePlan {
    pub source: String,
    pub dest: String,
    pub target_root: String,
    pub size_bytes: u64,
    pub file_count: u64,
    /// A program holds files open in the folder (rename test failed).
    pub in_use: bool,
    /// Names of running processes started from the folder or the
    /// owning app's install directory.
    pub processes: Vec<String>,
    /// The folder contains junctions/symlinks - refused for safety.
    pub has_links: bool,
    pub dest_exists: bool,
    pub same_drive: bool,
    /// Free space on the destination drive (0 when unknown).
    pub dest_free_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MovedItem {
    pub original: String,
    pub target: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub moved_at: i64,
    pub owner: String,
    /// Old copy that could not be deleted (empty when clean).
    pub leftover: String,
    /// The junction still exists and points to an existing target.
    pub ok: bool,
}

fn lc(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn strip_prefix_ci(path: &Path, base: &Path) -> Option<PathBuf> {
    let (p, b) = (lc(path), lc(base));
    if p.len() > b.len() && p.starts_with(&b) && p.as_bytes()[b.len()] == b'\\' {
        // Slice by the *original* base length (lowercasing may change
        // byte lengths of non-ASCII names); `get` never panics.
        let raw = path.to_string_lossy().replace('/', "\\");
        let raw_base = base.to_string_lossy().replace('/', "\\");
        let n = raw_base.trim_end_matches('\\').len();
        return raw.get(n + 1..).map(PathBuf::from);
    }
    None
}

fn drive_of(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    let s = s.trim_start_matches(r"\\?\");
    s.chars().take(2).collect::<String>().to_uppercase()
}

/// Destination for `src` inside `target_root`, mirroring the structure.
pub fn mirror_dest(
    src: &Path,
    target_root: &Path,
    profiles: &[PathBuf],
    primary: &Path,
) -> PathBuf {
    // Longest matching profile wins (C:\Users\a vs C:\Users\ab).
    let mut best: Option<(&PathBuf, PathBuf)> = None;
    for p in profiles {
        if let Some(rel) = strip_prefix_ci(src, p) {
            if best
                .as_ref()
                .map(|(b, _)| lc(b).len() < lc(p).len())
                .unwrap_or(true)
            {
                best = Some((p, rel));
            }
        }
    }
    if let Some((p, rel)) = best {
        if lc(p) == lc(primary) {
            return target_root.join(rel);
        }
        let user = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "user".to_string());
        return target_root.join("Users").join(user).join(rel);
    }
    // Outside any profile: drop the drive ("C:\ProgramData\X" -> "ProgramData\X").
    let raw = src.to_string_lossy().replace('/', "\\");
    let rest = raw
        .trim_start_matches(r"\\?\")
        .splitn(2, '\\')
        .nth(1)
        .unwrap_or("")
        .to_string();
    target_root.join(rest)
}

/// (files, bytes, reparse_points) of a tree, never following links.
pub fn tree_stats(root: &Path) -> (u64, u64, u64) {
    let (mut files, mut bytes, mut links) = (0u64, 0u64, 0u64);
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for e in rd.flatten() {
            let Ok(md) = std::fs::symlink_metadata(e.path()) else {
                continue;
            };
            if is_reparse(&md) {
                links += 1;
                continue;
            }
            if md.is_dir() {
                stack.push(e.path());
            } else {
                files += 1;
                bytes += md.len();
            }
        }
    }
    (files, bytes, links)
}

#[cfg(windows)]
fn is_reparse(md: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
fn is_reparse(md: &std::fs::Metadata) -> bool {
    md.file_type().is_symlink()
}

pub fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p)
        .map(|m| is_reparse(&m))
        .unwrap_or(false)
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn with_suffix(p: &Path, suffix: &str) -> PathBuf {
    let mut s = p.as_os_str().to_os_string();
    s.push(suffix);
    PathBuf::from(s)
}

/// Rename test: can the folder be renamed right now? Renames it back
/// immediately. `false` means a program has files open inside.
pub fn rename_test(src: &Path) -> bool {
    let tmp = with_suffix(src, ".dfm-locktest");
    if tmp.exists() {
        return false;
    }
    match std::fs::rename(src, &tmp) {
        Ok(()) => std::fs::rename(&tmp, src).is_ok(),
        Err(_) => false,
    }
}

/// Running processes whose executable lives under any of `prefixes`.
pub fn processes_under(prefixes: &[String]) -> Vec<String> {
    let prefixes: Vec<String> = prefixes
        .iter()
        .map(|p| p.trim().trim_end_matches('\\').to_string())
        .filter(|p| p.len() > 3)
        .collect();
    if prefixes.is_empty() || !cfg!(windows) {
        return Vec::new();
    }
    let conds = prefixes
        .iter()
        .map(|p| {
            format!(
                "$_.Path.StartsWith('{}\\', [StringComparison]::OrdinalIgnoreCase)",
                p.replace('\'', "''")
            )
        })
        .collect::<Vec<_>>()
        .join(" -or ");
    let script = format!(
        "Get-Process | Where-Object {{ $_.Path -and ({}) }} | Select-Object -ExpandProperty ProcessName -Unique",
        conds
    );
    let out = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        script.as_str(),
    ]))
    .output();
    match out {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

pub fn robocopy_pub(from: &Path, to: &Path) -> Result<(), String> {
    robocopy(from, to)
}

fn robocopy(from: &Path, to: &Path) -> Result<(), String> {
    let st = hidden(Command::new("robocopy").args([
        from.to_string_lossy().as_ref(),
        to.to_string_lossy().as_ref(),
        "/E",
        "/COPY:DAT",
        "/DCOPY:DAT",
        "/XJ",
        "/R:1",
        "/W:1",
        "/NFL",
        "/NDL",
        "/NJH",
        "/NJS",
        "/NP",
    ]))
    .status()
    .map_err(|e| format!("robocopy: {}", e))?;
    // robocopy: 0-7 = success variants, 8+ = at least one failure.
    let code = st.code().unwrap_or(16);
    if code > 7 {
        return Err(format!("copy failed (robocopy exit {})", code));
    }
    Ok(())
}

pub fn make_junction(link: &Path, target: &Path) -> Result<(), String> {
    let out = hidden(Command::new("cmd").args([
        "/C",
        "mklink",
        "/J",
        link.to_string_lossy().as_ref(),
        target.to_string_lossy().as_ref(),
    ]))
    .output()
    .map_err(|e| e.to_string())?;
    if !out.status.success() || !is_link(link) {
        return Err(format!(
            "could not create junction: {}{}",
            String::from_utf8_lossy(&out.stdout).trim(),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

/// Validation shared by plan + move.
fn validate(src: &Path, dest: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Err("source is not a directory".to_string());
    }
    if crate::classifier::is_protected_path(src) {
        return Err("protected: this is a protected system location".to_string());
    }
    if is_link(src) {
        return Err("already_link: this folder is already a link".to_string());
    }
    let (s, d) = (lc(src), lc(dest));
    if d.starts_with(&(s.clone() + "\\")) || s.starts_with(&(d.clone() + "\\")) || s == d {
        return Err("destination is inside the source (or the reverse)".to_string());
    }
    Ok(())
}

pub fn plan(
    src: &Path,
    target_root: &Path,
    profiles: &[PathBuf],
    primary: &Path,
    install_location: Option<&str>,
) -> Result<MovePlan, String> {
    let dest = mirror_dest(src, target_root, profiles, primary);
    validate(src, &dest)?;
    let (files, bytes, links) = tree_stats(src);
    let mut prefixes = vec![src.to_string_lossy().to_string()];
    if let Some(loc) = install_location {
        if !loc.trim().is_empty() {
            prefixes.push(loc.to_string());
        }
    }
    let dest_free = crate::drives::list_drives()
        .into_iter()
        .find(|d| d.mount.to_uppercase().starts_with(&drive_of(target_root)))
        .map(|d| d.free_bytes)
        .unwrap_or(0);
    Ok(MovePlan {
        source: src.to_string_lossy().to_string(),
        dest: dest.to_string_lossy().to_string(),
        target_root: target_root.to_string_lossy().to_string(),
        size_bytes: bytes,
        file_count: files,
        in_use: !rename_test(src),
        processes: processes_under(&prefixes),
        has_links: links > 0,
        dest_exists: dest.exists()
            && std::fs::read_dir(&dest)
                .map(|mut r| r.next().is_some())
                .unwrap_or(true),
        same_drive: drive_of(src) == drive_of(target_root),
        dest_free_bytes: dest_free,
    })
}

/// Result of a successful move: (dest, files, bytes, leftover_old_copy).
pub fn move_with_junction(src: &Path, dest: &Path) -> Result<(u64, u64, String), String> {
    validate(src, dest)?;
    if drive_of(src) == drive_of(dest) {
        return Err("same_drive: destination is on the same drive".to_string());
    }
    let (_, _, links) = tree_stats(src);
    if links > 0 {
        return Err(
            "has_links: the folder contains links/junctions - refused for safety".to_string(),
        );
    }
    if dest.exists() {
        let non_empty = std::fs::read_dir(dest)
            .map(|mut r| r.next().is_some())
            .unwrap_or(true);
        if non_empty {
            return Err(format!(
                "dest_exists: destination already exists: {}",
                dest.display()
            ));
        }
        let _ = std::fs::remove_dir(dest);
    }
    let moving = with_suffix(src, MOVING_SUFFIX);
    if moving.exists() {
        return Err(format!(
            "a previous move was interrupted - check {}",
            moving.display()
        ));
    }

    // 2) Lock test + keeps the original safe under a temporary name.
    std::fs::rename(src, &moving)
        .map_err(|e| format!("in_use: close the program that uses this folder ({})", e))?;

    let rollback = |dest: &Path, moving: &Path, src: &Path| {
        let _ = std::fs::remove_dir_all(dest);
        let _ = std::fs::rename(moving, src);
    };

    // 3) Copy.
    if let Some(parent) = dest.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            let _ = std::fs::rename(&moving, src);
            return Err(format!("cannot create destination: {}", e));
        }
    }
    if let Err(e) = robocopy(&moving, dest) {
        rollback(dest, &moving, src);
        return Err(e);
    }

    // 4) Verify.
    let (f1, b1, _) = tree_stats(&moving);
    let (f2, b2, _) = tree_stats(dest);
    if f1 != f2 || b1 != b2 {
        rollback(dest, &moving, src);
        return Err(format!(
            "verification failed ({} files/{} B vs {} files/{} B) - nothing changed",
            f1, b1, f2, b2
        ));
    }

    // 5) Junction at the original path.
    if let Err(e) = make_junction(src, dest) {
        let _ = std::fs::remove_dir(src); // in case a broken link was left
        rollback(dest, &moving, src);
        return Err(e);
    }

    // 6) Remove the old copy (non-fatal).
    let leftover = match std::fs::remove_dir_all(&moving) {
        Ok(()) => String::new(),
        Err(_) => moving.to_string_lossy().to_string(),
    };
    Ok((f1, b1, leftover))
}

/// Moves the data back to its original location and removes the junction.
pub fn restore(original: &Path, target: &Path) -> Result<(), String> {
    if !is_link(original) {
        return Err("the original path is not a link (already restored?)".to_string());
    }
    if !target.is_dir() {
        return Err(format!("moved data not found at {}", target.display()));
    }
    // Lock test on the real data.
    let held = with_suffix(target, RESTORING_SUFFIX);
    std::fs::rename(target, &held)
        .map_err(|e| format!("in_use: close the program that uses this folder ({})", e))?;
    let tmp = with_suffix(original, RESTORING_SUFFIX);
    if let Err(e) = robocopy(&held, &tmp) {
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::rename(&held, target);
        return Err(e);
    }
    let (f1, b1, _) = tree_stats(&held);
    let (f2, b2, _) = tree_stats(&tmp);
    if f1 != f2 || b1 != b2 {
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::rename(&held, target);
        return Err("verification failed - nothing changed".to_string());
    }
    // remove_dir on a junction removes only the link, never the data.
    if let Err(e) = std::fs::remove_dir(original) {
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::rename(&held, target);
        return Err(format!("could not remove junction: {}", e));
    }
    if let Err(e) = std::fs::rename(&tmp, original) {
        // Put the junction back so the app keeps working.
        let _ = std::fs::rename(&held, target);
        let _ = make_junction(original, target);
        return Err(format!("could not put data back: {}", e));
    }
    let _ = std::fs::remove_dir_all(&held);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirrors_primary_profile() {
        let profiles = vec![
            PathBuf::from(r"C:\Users\Janis"),
            PathBuf::from(r"C:\Users\Anna"),
        ];
        let d = mirror_dest(
            Path::new(r"C:\Users\Janis\AppData\Local\Foo"),
            Path::new(r"D:\DFM"),
            &profiles,
            Path::new(r"C:\Users\Janis"),
        );
        assert_eq!(d, Path::new(r"D:\DFM").join(r"AppData\Local\Foo"));
    }

    #[test]
    fn mirrors_other_profile_under_users() {
        let profiles = vec![
            PathBuf::from(r"C:\Users\Janis"),
            PathBuf::from(r"C:\Users\Anna"),
        ];
        let d = mirror_dest(
            Path::new(r"C:\Users\Anna\Documents\Game"),
            Path::new(r"D:\DFM"),
            &profiles,
            Path::new(r"C:\Users\Janis"),
        );
        assert_eq!(
            d,
            Path::new(r"D:\DFM")
                .join("Users")
                .join("Anna")
                .join(r"Documents\Game")
        );
    }

    #[test]
    fn mirrors_outside_profiles() {
        let d = mirror_dest(
            Path::new(r"C:\ProgramData\Foo"),
            Path::new(r"D:\DFM"),
            &[],
            Path::new(r"C:\Users\Janis"),
        );
        assert_eq!(d, Path::new(r"D:\DFM").join(r"ProgramData\Foo"));
    }
}
