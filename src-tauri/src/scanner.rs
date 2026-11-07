use crate::classifier::{classify, is_protected_path, Classification};
use crate::types::{FileEntry, FolderEntry, InstalledApp, ScanProgress, ScanReport};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Files at or above this size are reported in the "largest files" list.
pub const LARGE_FILE_MIN_BYTES: u64 = 50 * 1024 * 1024; // 50 MB
const MAX_FILE_ENTRIES: usize = 2_000;
/// Container expansion stops producing entries beyond this count.
const MAX_FOLDER_ENTRIES: usize = 30_000;
/// A directory with more subdirectories than this is never expanded.
const MAX_CONTAINER_SUBDIRS: usize = 200;

fn unix_secs(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn file_modified_secs(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .map(unix_secs)
        .unwrap_or(0)
}

fn file_created_secs(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.created())
        .map(unix_secs)
        .unwrap_or(0)
}

/// Junctions/symlinks read as `is_symlink` - a folder moved to another
/// drive leaves one behind; the UI marks it instead of counting.
fn is_link_path(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn dir_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn parent_string(path: &Path) -> String {
    path.parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// File entries inherit owner/type/risk from the directory containing
/// them - a big file inside `Discord\Cache` is attributed to Discord.
fn file_entry(path: &Path, size: u64, modified: i64) -> FileEntry {
    let parent = path.parent().map(|p| p.to_path_buf());
    let pc = parent.as_ref().map(|p| classify(p, &dir_name(p)));
    FileEntry {
        path: path.to_string_lossy().to_string(),
        name: dir_name(path),
        parent_path: parent_string(path),
        size_bytes: size,
        modified_at: modified,
        owner_app: pc.as_ref().and_then(|c| c.owner_app.clone()),
        detected_type: pc
            .as_ref()
            .map(|c| c.detected_type.clone())
            .unwrap_or_else(|| "file".to_string()),
        risk: pc
            .map(|c| c.risk.as_str().to_string())
            .unwrap_or_else(|| "yellow".to_string()),
        exists: true,
        last_verified_at: 0,
        is_hidden: is_hidden_path(path),
    }
}

/// Windows "hidden" attribute (no link following).
pub fn is_hidden_path(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        std::fs::symlink_metadata(path)
            .map(|m| m.file_attributes() & 0x2 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

struct WalkStats {
    size: u64,
    files: u64,
    folders: u64,
}

/// Cached sizes of protected system folders (`C:\Windows`, WindowsApps,
/// ProgramData\Microsoft...): lowercase path -> (bytes, files, folders,
/// measured_at). Windows keeps no folder sizes anywhere, so every tool
/// (Explorer properties, `dir /s`) walks all files - for C:\Windows that is
/// ~300k files on every scan. The scan reuses a recent measurement instead
/// and only re-walks after the cache expires (setting `scan.sysCacheDays`).
static SYS_SIZE_CACHE: std::sync::RwLock<Option<HashMap<String, (u64, u64, u64, i64)>>> =
    std::sync::RwLock::new(None);
/// Red folders below this size are cheap to walk - never cached.
pub const SYS_CACHE_MIN_BYTES: u64 = 500 * 1024 * 1024;

/// Installs the cache used by the next scan (`None` = always measure).
pub fn set_sys_size_cache(map: Option<HashMap<String, (u64, u64, u64, i64)>>) {
    *SYS_SIZE_CACHE.write().unwrap() = map;
}

fn cached_sys_size(lower: &str) -> Option<(u64, u64, u64, i64)> {
    SYS_SIZE_CACHE
        .read()
        .ok()?
        .as_ref()?
        .get(lower.trim_end_matches('\\'))
        .copied()
}

/// Note text marking a size that came from the cache.
pub const SYS_CACHE_NOTE: &str = "protected - size from cache";

/// Blocks while `pause` is set, emitting progress so the UI shows the
/// paused state. Returns false when the scan was cancelled while paused.
fn wait_while_paused(
    pause: &AtomicBool,
    cancel: &AtomicBool,
    at: &Path,
    progress: &(dyn Fn(&Path) + Sync),
) -> bool {
    if !pause.load(Ordering::Relaxed) {
        return !cancel.load(Ordering::Relaxed);
    }
    while pause.load(Ordering::Relaxed) {
        if cancel.load(Ordering::Relaxed) {
            return false;
        }
        progress(at);
        std::thread::sleep(Duration::from_millis(80));
    }
    !cancel.load(Ordering::Relaxed)
}

/// Recursively measures a directory without following symlinks/junctions.
/// Private subdirectories are skipped (their contents are never listed or
/// counted). `respect_protected = false` measures a protected root itself
/// (the user still wants to see how big e.g. WindowsApps is) without
/// itemizing its contents. Returns `None` when cancelled mid-walk.
fn measure_dir(
    root: &Path,
    private: &HashMap<String, String>,
    respect_protected: bool,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    denied: &mut Vec<String>,
    progress: &(dyn Fn(&Path) + Sync),
    // When set, large files met during the walk are collected here -
    // merging the "largest files" harvest into the same single pass
    // instead of walking the subtree twice.
    large_out: Option<&mut Vec<FileEntry>>,
) -> Option<WalkStats> {
    let mut stats = WalkStats {
        size: 0,
        files: 0,
        folders: 0,
    };
    let mut large = large_out;
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut tick = 0u32;

    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        if !wait_while_paused(pause, cancel, &dir, progress) {
            return None;
        }
        tick = tick.wrapping_add(1);
        if tick.is_multiple_of(64) {
            progress(&dir);
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => {
                denied.push(dir.to_string_lossy().to_string());
                continue;
            }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let ft = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if ft.is_symlink() {
                continue; // never follow links/junctions
            }
            if ft.is_dir() {
                if (respect_protected && is_protected_path(&path))
                    || private.contains_key(&path.to_string_lossy().to_lowercase())
                {
                    // Protected folders are not scanned deep; private
                    // folders keep their contents unlisted and uncounted.
                    continue;
                }
                stats.folders += 1;
                stack.push(path);
            } else if ft.is_file() {
                stats.files += 1;
                if let Ok(meta) = entry.metadata() {
                    let len = meta.len();
                    stats.size += len;
                    if len >= LARGE_FILE_MIN_BYTES
                        && large
                            .as_ref()
                            .map(|v| v.len() < MAX_FILE_ENTRIES)
                            .unwrap_or(false)
                    {
                        large.as_mut().unwrap().push(file_entry(
                            &path,
                            len,
                            meta.modified().map(unix_secs).unwrap_or(0),
                        ));
                    }
                }
            }
        }
    }
    Some(stats)
}

/// Mutable state shared by the recursive `process_dir` walker. Shared
/// collections sit behind Mutex / atomics so several top-level children
/// of a scan root can be walked by parallel worker threads (a drive scan
/// is dominated by a few huge subtrees like Windows / Users).
struct ScanCtx<'a> {
    cancel: &'a AtomicBool,
    pause: &'a AtomicBool,
    private: &'a std::collections::HashMap<String, String>,
    denied: &'a Mutex<Vec<String>>,
    folders: &'a Mutex<Vec<FolderEntry>>,
    files_out: &'a Mutex<Vec<FileEntry>>,
    seen_paths: &'a Mutex<HashSet<String>>,
    dirs: &'a AtomicU64,
    files_seen: &'a AtomicU64,
    entries: &'a AtomicU64,
    /// Normalized lowercase install path -> owning app name.
    app_roots: &'a std::collections::HashMap<String, String>,
    /// Publisher index - vendor containers under AppData (Adobe,
    /// Microsoft, Packages) may expand one level, everything else stays
    /// a leaf so a zone scan lists only the per-app folders.
    pubs: &'a [crate::publishers::PubEntry],
    progress: &'a (dyn Fn(&Path) + Sync),
}

/// Deeper expansion budget for known data zones (AppData, Program Files,
/// ProgramData, Saved Games, Documents) so a whole-drive scan still reaches
/// per-app folders like `...\AppData\Local\<App>`.
fn expand_budget(path: &Path) -> u8 {
    // Trailing "/" so the zone dir itself (e.g. `...\AppData`) also gets
    // the deeper budget - otherwise it would stay a blob in a drive scan.
    let n = format!("{}/", path.to_string_lossy().replace('\\', "/").to_lowercase());
    if n.contains("/appdata/")
        || n.contains("/programdata/")
        || n.contains("/program files")
        || n.contains("/saved games")
        || n.contains("/my games")
        || n.contains("/documents/")
        || n.contains("/downloads/")
        || n.contains("/desktop/")
        || n.contains("/onedrive")
        || n.contains("/games/")
        || n.contains("/game/")
        || n.contains("/portable")
    {
        5
    } else {
        3
    }
}

/// Depth below a data-zone root (`AppData\{Local|LocalLow|Roaming}` or
/// `ProgramData`): 0 = outside a zone; 1 = a direct zone child (the
/// per-app folder level); 2 = one level below (product inside a vendor
/// container); 3+ = deeper internals, folded into the parent.
fn appdata_zone_depth(path_lower: &str) -> u8 {
    for zone in [
        "appdata\\local\\",
        "appdata\\locallow\\",
        "appdata\\roaming\\",
        "programdata\\",
    ] {
        if let Some(pos) = path_lower.find(zone) {
            let rest = path_lower[pos + zone.len()..].trim_end_matches('\\');
            if rest.is_empty() {
                return 0;
            }
            return rest.split('\\').count() as u8;
        }
    }
    0
}

/// Marker check on a directory's direct file names: a hit means the folder
/// is a single app/game dir (has .exe, engine markers, manifests) and must
/// stay one entry instead of being expanded.
fn has_app_marker(names: &[String]) -> bool {
    let has = |s: &str| names.iter().any(|n| n == s);
    let ends = |s: &str| names.iter().any(|n| n.ends_with(s));
    has("steam_appid.txt")
        || has("unityplayer.dll")
        || ends("_data")
        || ends(".uproject")
        || has("app.asar")
        || has("package.json")
        || has("tauri.conf.json")
        || ends(".exe")
        // A bare .dll alone is not an app-root signal (support dirs are
        // full of them); it still counts inside identify/markers.
}

struct Probe {
    subdirs: Vec<PathBuf>,
    file_size: u64,
    file_count: u64,
    large_files: Vec<(PathBuf, u64, i64)>,
}

/// Probes a generic directory: returns its direct subdirs plus loose-file
/// stats when it qualifies as a *container* (unknown type, no app markers,
/// 1..=MAX_CONTAINER_SUBDIRS subdirs). `None` = treat as a leaf entry.
/// Well-known zone folders that must ALWAYS be itemized in a drive scan,
/// no matter how many children they have or how they classify - so one
/// `C:\` scan also fills the AppData / Documents / Program Files views.
pub(crate) fn is_zone_container(lower: &str) -> bool {
    let p = lower.trim_end_matches('\\');
    let segs: Vec<&str> = p.split('\\').filter(|s| !s.is_empty()).collect();
    match segs.as_slice() {
        [_, "users"] => true,
        [_, "users", _] => true,
        [_, "users", _, "appdata"] => true,
        [_, "users", _, "appdata", "local" | "roaming" | "locallow"] => true,
        [_, "users", _, "documents" | "saved games" | "downloads"] => true,
        [_, "users", _, "documents", "my games"] => true,
        [_, "programdata" | "program files" | "program files (x86)"] => true,
        _ => false,
    }
}

fn probe_container(path: &Path, c: &Classification) -> Option<Probe> {
    let zone = is_zone_container(&path.to_string_lossy().to_lowercase());
    if c.detected_type != "unknown" && !zone {
        return None;
    }
    let rd = fs::read_dir(path).ok()?;
    let mut probe = Probe {
        subdirs: Vec::new(),
        file_size: 0,
        file_count: 0,
        large_files: Vec::new(),
    };
    let mut names = Vec::new();
    for e in rd.flatten() {
        let ft = match e.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            probe.subdirs.push(e.path());
            if probe.subdirs.len() > MAX_CONTAINER_SUBDIRS && !zone {
                return None;
            }
        } else if ft.is_file() {
            names.push(e.file_name().to_string_lossy().to_lowercase());
            if let Ok(m) = e.metadata() {
                probe.file_size += m.len();
                probe.file_count += 1;
                if m.len() >= LARGE_FILE_MIN_BYTES {
                    probe.large_files.push((
                        e.path(),
                        m.len(),
                        m.modified().map(unix_secs).unwrap_or(0),
                    ));
                }
            }
        }
    }
    if probe.subdirs.is_empty() || (has_app_marker(&names) && !zone) {
        return None;
    }
    Some(probe)
}

fn push_entry(
    ctx: &mut ScanCtx,
    path: &Path,
    name: String,
    c: &Classification,
    s: &WalkStats,
    note: Option<String>,
    is_container: bool,
    owner_source: &'static str,
) {
    if ctx.folders.lock().unwrap().len() >= MAX_FOLDER_ENTRIES {
        return;
    }
    if !ctx
        .seen_paths
        .lock()
        .unwrap()
        .insert(path.to_string_lossy().to_lowercase())
    {
        return;
    }
    ctx.folders.lock().unwrap().push(FolderEntry {
        path: path.to_string_lossy().to_string(),
        name,
        parent_path: parent_string(path),
        size_bytes: s.size,
        file_count: s.files,
        folder_count: s.folders,
        modified_at: file_modified_secs(path),
        detected_type: c.detected_type.clone(),
        risk: c.risk.as_str().to_string(),
        owner_app: c.owner_app.clone(),
        owner_vendor: None,
        owner_source: c.owner_app.as_ref().map(|_| owner_source.to_string()),
        confidence: c.confidence,
        is_ignored: false,
        note,
        exists: true,
        last_verified_at: 0,
        first_seen_at: None,
        is_new: false,
        created_at: file_created_secs(path),
        is_link: is_link_path(path),
        is_container,
        is_hidden: is_hidden_path(path),
    });
    ctx.entries.fetch_add(1, Ordering::Relaxed);
}

/// Locale resource dirs (`en-us`, `fr-fr`, `zh-tw`, `de`, ...) are pure
/// per-language blobs - they duplicate hundreds of times under app
/// folders. Their bytes count toward the parent but they are never
/// listed or expanded as individual entries.
fn is_locale_dir_name(name: &str) -> bool {
    let n = name.trim().to_lowercase();
    if n.len() == 2 && n.bytes().all(|b| b.is_ascii_lowercase()) {
        return true;
    }
    let parts: Vec<&str> = n.split(|c| c == '-' || c == '_').collect();
    parts.len() == 2
        && (2..=3).contains(&parts[0].len())
        && (2..=4).contains(&parts[1].len())
        && parts
            .iter()
            .all(|p| p.bytes().all(|b| b.is_ascii_lowercase()))
}

/// Processes one directory: protected/private folders become flag entries;
/// generic containers are expanded so their children become individual
/// entries (the container keeps an `is_container` row excluded from byte
/// sums); everything else is measured and listed as a single entry.
/// Returns the directory's stats for the parent container, `None` = cancel.
fn process_dir(path: &Path, depth: u8, ctx: &mut ScanCtx) -> Option<WalkStats> {
    if ctx.cancel.load(Ordering::Relaxed) {
        return None;
    }
    if !wait_while_paused(ctx.pause, ctx.cancel, path, ctx.progress) {
        return None;
    }
    let lower = path.to_string_lossy().to_lowercase();
    let priv_mode = ctx.private.get(&lower).map(|s| s.as_str());
    if priv_mode == Some("ignore") {
        return Some(WalkStats {
            size: 0,
            files: 0,
            folders: 0,
        });
    }
    let name = dir_name(path);
    let c = classify(path, &name);
    // Locale resource dirs: measured (bytes roll into the parent) but
    // never listed or expanded - they are pure noise duplicates.
    if is_locale_dir_name(&name) {
        let mut l_denied = Vec::new();
        let stats = measure_dir(
            path,
            ctx.private,
            true,
            ctx.cancel,
            ctx.pause,
            &mut l_denied,
            ctx.progress,
            None,
        )?;
        ctx.denied.lock().unwrap().extend(l_denied);
        ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
        ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
        return Some(stats);
    }
    let zero = || WalkStats {
        size: 0,
        files: 0,
        folders: 0,
    };
    if priv_mode == Some("noscan") {
        push_entry(
            ctx,
            path,
            name,
            &c,
            &zero(),
            Some("private - contents not scanned".to_string()),
            false,
            "rules",
        );
        return Some(zero());
    }
    if c.risk.as_str() == "red" {
        // Protected areas are never itemized, but their real size is
        // still measured so the user sees what they occupy (e.g. the
        // WindowsApps or Windows folder totals).
        if let Some((size, files, folders, at)) = cached_sys_size(&lower) {
            let stats = WalkStats { size, files, folders };
            ctx.dirs.fetch_add(folders + 1, Ordering::Relaxed);
            ctx.files_seen.fetch_add(files, Ordering::Relaxed);
            push_entry(
                ctx,
                path,
                name,
                &c,
                &stats,
                Some(format!(
                    "{SYS_CACHE_NOTE} ({})",
                    chrono::DateTime::from_timestamp(at, 0)
                        .map(|d| d.format("%Y-%m-%d").to_string())
                        .unwrap_or_default()
                )),
                false,
                "rules",
            );
            return Some(stats);
        }
        let mut l_denied = Vec::new();
        let stats = measure_dir(
            path,
            ctx.private,
            false,
            ctx.cancel,
            ctx.pause,
            &mut l_denied,
            ctx.progress,
            None,
        )?;
        ctx.denied.lock().unwrap().extend(l_denied);
        ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
        ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
        push_entry(
            ctx,
            path,
            name,
            &c,
            &stats,
            Some("protected - contents not listed".to_string()),
            false,
            "rules",
        );
        return Some(stats);
    }

    // Known application/game install root (registry, Store, launcher,
    // user-registered): the directory itself is the unit - measured and
    // attributed to the app, its contents never itemized.
    if let Some(app_name) = ctx.app_roots.get(lower.trim_end_matches('\\')) {
        let mut c = c;
        c.owner_app = Some(app_name.clone());
        if c.confidence < 95 {
            c.confidence = 95;
        }
        let mut l_denied = Vec::new();
        let stats = measure_dir(
            path,
            ctx.private,
            true,
            ctx.cancel,
            ctx.pause,
            &mut l_denied,
            ctx.progress,
            None,
        )?;
        ctx.denied.lock().unwrap().extend(l_denied);
        ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
        ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
        push_entry(
            ctx,
            path,
            name,
            &c,
            &stats,
            None,
            false,
            "install_location",
        );
        return Some(stats);
    }

    // Container expansion - private folders never expand.
    // AppData zones (Local/LocalLow/Roaming): their direct children ARE
    // the per-app folders - always leaf entries. Only vendor containers
    // (a publisher-named dir like `Adobe`, or `Packages` holding Store
    // app data) expand, and only to their own children.
    let zd = appdata_zone_depth(&lower);
    if zd >= 2 {
        // Depth 2 = a product inside a vendor container (listed); any
        // deeper folds into its parent's size without its own row.
        let mut l_denied = Vec::new();
        let mut l_files = Vec::new();
        let stats = measure_dir(
            path,
            ctx.private,
            true,
            ctx.cancel,
            ctx.pause,
            &mut l_denied,
            ctx.progress,
            if priv_mode.is_none() {
                Some(&mut l_files)
            } else {
                None
            },
        )?;
        ctx.denied.lock().unwrap().extend(l_denied);
        ctx.files_out.lock().unwrap().extend(l_files);
        ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
        ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
        if zd == 2 && (stats.size > 0 || priv_mode.is_some()) {
            push_entry(ctx, path, name, &c, &stats, None, false, "rules");
        }
        return Some(stats);
    }
    let zone_child_is_vendor = zd == 1
        && priv_mode.is_none()
        && (norm_key(&name) == "packages"
            || crate::publishers::match_publisher(&name, ctx.pubs).is_some());
    if zd == 1 && !zone_child_is_vendor {
        // A per-app folder directly under a zone root: leaf entry.
        let mut l_denied = Vec::new();
        let mut l_files = Vec::new();
        let stats = measure_dir(
            path,
            ctx.private,
            true,
            ctx.cancel,
            ctx.pause,
            &mut l_denied,
            ctx.progress,
            if priv_mode.is_none() {
                Some(&mut l_files)
            } else {
                None
            },
        )?;
        ctx.denied.lock().unwrap().extend(l_denied);
        ctx.files_out.lock().unwrap().extend(l_files);
        ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
        ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
        if stats.size > 0 || priv_mode.is_some() {
            push_entry(ctx, path, name, &c, &stats, None, false, "rules");
        }
        return Some(stats);
    }

    if priv_mode.is_none()
        && (depth < expand_budget(path) || is_zone_container(&lower))
        && ctx.folders.lock().unwrap().len() < MAX_FOLDER_ENTRIES
    {
        if let Some(probe) = probe_container(path, &c) {
            let mut acc = WalkStats {
                size: probe.file_size,
                files: probe.file_count,
                folders: 0,
            };
            ctx.files_seen
                .fetch_add(probe.file_count, Ordering::Relaxed);
            {
                let mut files = ctx.files_out.lock().unwrap();
                for (p, len, mtime) in probe.large_files {
                    files.push(file_entry(&p, len, mtime));
                }
            }
            for sub in probe.subdirs {
                match process_dir(&sub, depth + 1, ctx) {
                    Some(s) => {
                        acc.size += s.size;
                        acc.files += s.files;
                        acc.folders += s.folders + 1;
                    }
                    None => return None,
                }
            }
            ctx.dirs.fetch_add(1, Ordering::Relaxed);
            push_entry(
                ctx,
                path,
                name,
                &c,
                &acc,
                Some("container - children listed".to_string()),
                true,
                "rules",
            );
            return Some(acc);
        }
    }

    // Leaf entry: measure the whole subtree once, collecting large files
    // in the same walk (used to be a second full traversal).
    let mut l_denied = Vec::new();
    let mut l_files = Vec::new();
    let stats = measure_dir(
        path,
        ctx.private,
        true,
        ctx.cancel,
        ctx.pause,
        &mut l_denied,
        ctx.progress,
        // "count" mode shows the size but must not list file contents.
        if priv_mode.is_none() {
            Some(&mut l_files)
        } else {
            None
        },
    )?;
    ctx.denied.lock().unwrap().extend(l_denied);
    ctx.files_out.lock().unwrap().extend(l_files);
    ctx.dirs.fetch_add(stats.folders + 1, Ordering::Relaxed);
    ctx.files_seen.fetch_add(stats.files, Ordering::Relaxed);
    // Noise filter: empty folders and small unidentified leftovers
    // (per-user shell dirs, stray x86 shells, etc.) are never listed -
    // their bytes still count toward the parent container's total.
    // Data zones keep every non-empty folder (ownership view needs them).
    const MIN_LEAF_BYTES: u64 = 10 * 1024 * 1024; // 10 MB
    let in_data_zone = {
        let p = format!("{}/", lower.replace('\\', "/"));
        p.contains("/appdata/")
            || p.contains("/programdata/")
            || p.contains("/documents/")
            || p.contains("/saved games/")
    };
    let listable = stats.size > 0
        && (stats.size >= MIN_LEAF_BYTES
            || c.detected_type != "unknown"
            || in_data_zone
            || priv_mode.is_some());
    if listable {
        push_entry(ctx, path, name, &c, &stats, None, false, "rules");
    }
    Some(stats)
}

/// Scans one level deep inside each target root: every direct child
/// directory becomes a `FolderEntry` with its recursive size, and large
/// files anywhere under the target are collected. Generic container
/// folders (e.g. `Program Files\Adobe`, `Games`) are expanded so their
/// children get individual entries.
///
/// This is read-only: nothing is created, moved, or deleted.
/// `app_roots` maps normalized lowercase install paths to app names -
/// those directories are treated as single app/game units (measured and
/// attributed, contents never itemized).
pub fn run_scan(
    targets: &[String],
    private: &std::collections::HashMap<String, String>,
    app_roots: &std::collections::HashMap<String, String>,
    pubs: &[crate::publishers::PubEntry],
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on_progress: impl FnMut(ScanProgress) + Send,
) -> ScanReport {
    let scan_id = format!("scan-{}", unix_secs(SystemTime::now()));
    let started = unix_secs(SystemTime::now());
    // Drop targets nested inside another selected target - scanning
    // "C:\" already covers "C:\Users\x\Documents". Original strings are
    // kept (a trailing backslash on a drive root is significant).
    let norm = |s: &str| s.trim_end_matches(['\\', '/']).to_lowercase();
    let mut roots: Vec<String> = targets.to_vec();
    roots.sort_by_key(|t| norm(t));
    roots.dedup_by(|a, b| norm(a) == norm(b));
    let rootset: Vec<String> = roots.iter().map(|r| norm(r)).collect();
    let targets: Vec<String> = roots
        .iter()
        .enumerate()
        .filter(|(i, t)| {
            let tl = norm(t);
            !rootset.iter().enumerate().any(|(j, o)| {
                *i != j && tl.len() > o.len() && tl.starts_with(&format!("{}\\", o))
            })
        })
        .map(|(_, t)| t.clone())
        .collect();
    let mut report = ScanReport {
        scan_id: scan_id.clone(),
        started_at: started,
        targets: targets.clone(),
        ..Default::default()
    };
    let denied: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let folders_out: Mutex<Vec<FolderEntry>> = Mutex::new(Vec::new());
    let files_collected: Mutex<Vec<FileEntry>> = Mutex::new(Vec::new());
    let dirs_scanned_live = AtomicU64::new(0);
    let files_seen_live = AtomicU64::new(0);
    let entries_found = AtomicU64::new(0);
    let seen_paths: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
    let on_progress = Mutex::new(on_progress);
    let last_emit = Mutex::new(Instant::now() - Duration::from_millis(500));

    let progress = |path: &Path| {
        // While paused every worker thread sits in wait_while_paused and
        // calls this every 80 ms with its own path - emitting all of that
        // re-rendered the page dozens of times a second (flicker). A slow
        // heartbeat is enough to show the paused state.
        let paused = pause.load(Ordering::Relaxed);
        let mut le = match last_emit.lock() {
            Ok(l) => l,
            Err(_) => return,
        };
        let gap = if paused { 600 } else { 120 };
        if le.elapsed() >= Duration::from_millis(gap) {
            *le = Instant::now();
            drop(le);
            if let Ok(mut f) = on_progress.lock() {
                f(ScanProgress {
                    scan_id: scan_id.clone(),
                    current_path: path.to_string_lossy().to_string(),
                    dirs_scanned: dirs_scanned_live.load(Ordering::Relaxed),
                    files_seen: files_seen_live.load(Ordering::Relaxed),
                    entries_found: entries_found.load(Ordering::Relaxed),
                    done: false,
                    cancelled: false,
                    paused,
                });
            }
        }
    };

    'outer: for target in &targets {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let root = PathBuf::from(target);
        if !root.exists() {
            denied
                .lock()
                .unwrap()
                .push(format!("{} (not found)", target));
            continue;
        }
        if is_protected_path(&root) {
            let name = dir_name(&root);
            let c = classify(&root, &name);
            let zero = WalkStats {
                size: 0,
                files: 0,
                folders: 0,
            };
            let mut ctx = ScanCtx {
                cancel,
                pause,
                private,
                denied: &denied,
                folders: &folders_out,
                files_out: &files_collected,
                seen_paths: &seen_paths,
                dirs: &dirs_scanned_live,
                files_seen: &files_seen_live,
                entries: &entries_found,
                app_roots,
                pubs,
                progress: &progress,
            };
            push_entry(
                &mut ctx,
                &root,
                name,
                &c,
                &zero,
                Some("protected - deep scan skipped".to_string()),
                false,
                "rules",
            );
            continue;
        }
        if root.is_file() {
            if let Ok(meta) = root.metadata() {
                files_collected.lock().unwrap().push(file_entry(
                    &root,
                    meta.len(),
                    meta.modified().map(unix_secs).unwrap_or(0),
                ));
            }
            continue;
        }

        // Enumerate direct children of the target root.
        let children = match fs::read_dir(&root) {
            Ok(c) => c,
            Err(_) => {
                denied
                    .lock()
                    .unwrap()
                    .push(root.to_string_lossy().to_string());
                continue;
            }
        };

        // Split children into dir paths (processed in parallel) and
        // loose files (handled right here - they are cheap metadata).
        let mut dir_children: Vec<PathBuf> = Vec::new();
        for child in children.flatten() {
            let path = child.path();
            let ft = match child.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_file() {
                files_seen_live.fetch_add(1, Ordering::Relaxed);
                if let Ok(meta) = child.metadata() {
                    if meta.len() >= LARGE_FILE_MIN_BYTES {
                        files_collected.lock().unwrap().push(file_entry(
                            &path,
                            meta.len(),
                            meta.modified().map(unix_secs).unwrap_or(0),
                        ));
                    }
                }
                continue;
            }
            if ft.is_dir() {
                dir_children.push(path);
            }
        }

        // Process child dirs in parallel waves - a whole-drive scan is
        // dominated by a handful of huge subtrees (Windows, Users,
        // Program Files); measuring them sequentially was the scan's
        // main wall-clock cost.
        const WORKERS: usize = 6;
        let mut i = 0;
        while i < dir_children.len() {
            if cancel.load(Ordering::Relaxed) {
                break 'outer;
            }
            let chunk = &dir_children[i..(i + WORKERS).min(dir_children.len())];
            let results: Vec<Option<WalkStats>> = std::thread::scope(|s| {
                let handles: Vec<_> = chunk
                    .iter()
                    .map(|p| {
                        s.spawn(|| {
                            let mut ctx = ScanCtx {
                                cancel,
                                pause,
                                private,
                                denied: &denied,
                                folders: &folders_out,
                                files_out: &files_collected,
                                seen_paths: &seen_paths,
                                dirs: &dirs_scanned_live,
                                files_seen: &files_seen_live,
                                entries: &entries_found,
                                app_roots,
                                pubs,
                                progress: &progress,
                            };
                            process_dir(p, 1, &mut ctx)
                        })
                    })
                    .collect();
                handles
                    .into_iter()
                    .map(|h| h.join().unwrap_or(None))
                    .collect()
            });
            if results.iter().any(|r| r.is_none()) {
                break 'outer;
            }
            i += WORKERS;
        }
    }

    report.folders = folders_out.into_inner().unwrap();
    report.files = files_collected.into_inner().unwrap();
    report.cancelled = cancel.load(Ordering::Relaxed);
    report.finished_at = unix_secs(SystemTime::now());
    report.denied_paths = denied.into_inner().unwrap();
    report.dirs_scanned = dirs_scanned_live.load(Ordering::Relaxed);
    report.files_seen = files_seen_live.load(Ordering::Relaxed);
    for f in &mut report.folders {
        f.last_verified_at = report.finished_at;
    }
    for f in &mut report.files {
        f.last_verified_at = report.finished_at;
    }
    report
        .folders
        .sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    report
        .files
        .sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    report.files.truncate(MAX_FILE_ENTRIES);
    report
}

/// Generic folder names that must never be fuzzy-matched to an app.
const FUZZY_STOP: &[&str] = &[
    "application", "applications", "base", "setup", "data", "common", "shared",
    "config", "cache", "update", "updater", "updates", "service", "services",
    "helper", "tools", "runtime", "client", "launcher", "plugins", "studio",
    "system", "temp", "logs", "backup", "settings", "user", "users", "default",
    "local", "global", "program", "programs", "install", "installer", "web",
    "desktop", "driver", "drivers", "packages", "package", "library", "lib",
];

/// Pre-normalised view of one installed app so `find_owner` does not
/// rebuild lowercase/stripped strings for every folder × app pair.
struct OwnerIdx<'a> {
    app: &'a InstalledApp,
    norm_name: String,
    norm_publisher: Option<String>,
    norm_loc: Option<String>,
}

fn norm_key(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Matches scanned folders to installed applications (confidence in
/// parentheses):
///
/// 1. the folder sits inside an app's recorded install location (95);
/// 2. exact normalised name match (85);
/// 3. publisher match (70);
/// 4. fuzzy name contains-match, min 4 chars (60).
///
/// Store apps share the same tiers.
fn find_owner<'a>(
    path: &str,
    name: &str,
    idx: &'a [OwnerIdx<'a>],
    pubs: &[crate::publishers::PubEntry],
) -> Option<(&'a InstalledApp, u8, &'static str)> {
    let pl = path.to_lowercase().replace('/', "\\");
    for e in idx {
        if let Some(ll) = &e.norm_loc {
            if ll.len() > 3
                && (pl == *ll
                    || (pl.len() > ll.len()
                        && pl.starts_with(ll)
                        && pl.as_bytes()[ll.len()] == b'\\'))
            {
                return Some((
                    e.app,
                    95,
                    if e.app.kind == "store" {
                        "store"
                    } else {
                        "install_location"
                    },
                ));
            }
        }
    }
    let nn = norm_key(name);
    if nn.len() < 3 {
        return None;
    }
    // Parent directory name match: `Microsoft GameInput\x86` inherits the
    // owner of "Microsoft GameInput" without needing its own marker.
    if let Some(parent) = pl.rsplit('\\').nth(1) {
        let pnn = norm_key(parent);
        if pnn.len() >= 4 && pnn != nn {
            for e in idx {
                if e.norm_name == pnn {
                    return Some((e.app, 80, "parent_name"));
                }
            }
        }
    }
    for e in idx {
        if e.norm_name == nn {
            return Some((
                e.app,
                85,
                if e.app.kind == "store" {
                    "store"
                } else {
                    "registry_name"
                },
            ));
        }
    }
    // Reverse-DNS / bundle ids: "com.aidevstudio.desktop", "jan.ai.app"
    // -> try each meaningful token against the app names.
    if name.contains('.') {
        const NOISE: &[&str] = &[
            "com", "org", "net", "io", "app", "apps", "desktop", "ai", "dev", "www",
            "co", "inc", "ltd", "exe", "local", "electron",
        ];
        for tok in name.split('.') {
            let tn = norm_key(tok);
            if tn.len() < 3 || NOISE.contains(&tn.as_str()) {
                continue;
            }
            for e in idx {
                if e.norm_name == tn {
                    return Some((e.app, 75, "registry_name"));
                }
            }
        }
    }
    for e in idx {
        if let Some(pn) = &e.norm_publisher {
            if *pn == nn && nn.len() >= 4 {
                return Some((e.app, 70, "publisher"));
            }
        }
    }
    // Env-paths caches ("prisma-nodejs", "claude-cli-nodejs") belong to
    // the tool named before the suffix, not to Node.js itself.
    if nn.ends_with("nodejs") && nn.len() > 6 {
        return None;
    }
    if FUZZY_STOP.contains(&nn.as_str()) {
        return None;
    }
    if nn.len() >= 4 {
        // A folder literally named after a vendor ("Adobe", "Microsoft")
        // belongs to the publisher, not to a random product containing
        // the word - the publisher_db tier claims it instead.
        let nn_is_vendor = pubs.iter().any(|e| e.norm_alias == nn);
        if !nn_is_vendor {
            for e in idx {
                let an = &e.norm_name;
                // Prefix match only, and the shorter name must cover at
                // least half of the longer one: "aidevstudiotheia" ->
                // "AI Dev Studio" yes; "application" -> "...Application
                // Compatibility Fix Database" no; "microsoftvisualstudio"
                // -> "VS 2010 Tools for Office Runtime" no.
                // Folder shorter than the app name ("microsoftvisualstudio"
                // vs "...studiocode") must cover >= 85% - otherwise it is
                // a family/vendor folder, not this product.
                let folder_shorter = nn.len() < an.len();
                let (short, long) = if folder_shorter { (&nn, an) } else { (an, &nn) };
                let enough = if folder_shorter {
                    short.len() * 100 >= long.len() * 85
                } else {
                    short.len() * 2 >= long.len()
                };
                if an.len() >= 4 && long.starts_with(short.as_str()) && enough {
                    return Some((
                        e.app,
                        60,
                        if e.app.kind == "store" {
                            "store"
                        } else {
                            "registry_name_fuzzy"
                        },
                    ));
                }
            }
        }
    }
    None
}

/// Detects portable apps and games by marker files inside the folder
/// itself (no recursion, no writes):
/// steam_appid.txt / UnityPlayer.dll / *_Data / *.uproject /
/// Saved\SaveGames / app.asar / package.json / tauri.conf.json / *.exe
fn detect_markers(path: &str, name: &str) -> Option<(&'static str, String, u8, &'static str)> {
    let p = Path::new(path);
    let rd = fs::read_dir(p).ok()?;
    let mut names = Vec::new();
    for e in rd.flatten().take(400) {
        names.push(e.file_name().to_string_lossy().to_lowercase());
    }
    let has = |s: &str| names.iter().any(|n| n == s);
    let ends = |s: &str| names.iter().any(|n| n.ends_with(s));
    if has("steam_appid.txt") {
        return Some(("game_data", name.to_string(), 80, "steam"));
    }
    if has("unityplayer.dll") || ends("_data") {
        return Some(("game_data", name.to_string(), 75, "unity"));
    }
    if ends(".uproject") {
        return Some(("game_data", name.to_string(), 75, "unreal"));
    }
    if has("saved") {
        if let Ok(sd) = fs::read_dir(p.join("Saved")) {
            let sub: Vec<String> = sd
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_lowercase())
                .collect();
            if sub
                .iter()
                .any(|s| s == "savegames" || s == "logs" || s == "crashes")
            {
                return Some(("game_data", name.to_string(), 70, "unreal"));
            }
        }
    }
    if has("app.asar") || has("package.json") || has("tauri.conf.json") {
        return Some(("app_data", name.to_string(), 65, "electron"));
    }
    if ends(".exe") {
        // A folder holding only helper executables (crashreporter.exe,
        // unins000.exe, updater.exe, anticheat stubs...) is a component
        // dir, not an installable product - the main-exe heuristic must
        // find a plausible entry point before we call it portable.
        let Some(pick) = crate::identify::pick_main_exe(p) else {
            return None;
        };
        // Prefer the exe's ProductName over the folder name - it is the
        // real product title and matches the installed-apps list better.
        let owner = crate::identify::version_info(&pick.path)
            .map(|(prod, _)| prod)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| name.to_string());
        let l = path.to_lowercase().replace('/', "\\");
        let gameish = crate::gamedetect::path_looks_gameish(&l)
            || l.contains("\\my games\\")
            || crate::gamedetect::dir_game_score(p) >= 50;
        let dtype = if gameish { "portable_game" } else { "portable_app" };
        return Some((dtype, owner, 60, "portable"));
    }
    None
}

/// Fills `owner_app`/`owner_source` for unowned entries using the
/// installed-apps list plus folder marker detection. Never touches RED.
/// Runs post-scan on real Windows only; mock/demo data is already owned.
/// `pubs` is the known-publisher index (built-in + user additions) used
/// as the last-resort owner label.
pub fn enrich_owners(
    report: &mut ScanReport,
    apps: &[InstalledApp],
    pubs: &[crate::publishers::PubEntry],
) {
    let idx: Vec<OwnerIdx> = apps
        .iter()
        .map(|a| OwnerIdx {
            app: a,
            // "7-Zip 26.03 (x64)" -> "7zip": versions never appear in
            // folder names and broke exact matches.
            norm_name: norm_key(&crate::uninstall::base_name(&a.name)),
            norm_publisher: a.publisher.as_deref().map(norm_key),
            norm_loc: a
                .install_location
                .as_deref()
                .map(|l| l.trim_end_matches('\\').to_lowercase().replace('/', "\\")),
        })
        .collect();
    for f in report.folders.iter_mut() {
        if f.owner_app.is_some() || f.risk == "red" {
            continue;
        }
        // Windows' own folders / structural containers (Desktop, Temp,
        // Users...) are labelled by `attribute_system_and_parents` - an
        // exe lying on the Desktop must not make it a "portable app".
        if system_kind(&f.path.to_lowercase().replace('/', "\\")).is_some() {
            continue;
        }
        if let Some((app, conf, source)) = find_owner(&f.path, &f.name, &idx, pubs) {
            // A folder named after the publisher ("Adobe", "NVIDIA
            // Corporation") is shared by all that vendor's products - it
            // belongs to the vendor, not to one random product, unless
            // the vendor has exactly one installed app.
            // Same vendor = publisher names sharing a prefix ("Adobe" /
            // "Adobe Inc.", "Realtek" / "Realtek Semiconductor Corp.").
            let fold = norm_key(&f.name);
            let vendor_apps = idx
                .iter()
                .filter(|e| {
                    e.norm_publisher
                        .as_deref()
                        .map(|p| p.len() >= 4 && (p.starts_with(&fold) || fold.starts_with(p)))
                        .unwrap_or(false)
                })
                .count();
            f.owner_app = Some(if source == "publisher" && vendor_apps > 1 {
                // Canonical vendor label from the publisher DB when known.
                crate::publishers::match_publisher(&f.name, pubs)
                    .map(|(n, _)| n)
                    .or_else(|| app.publisher.clone())
                    .unwrap_or_else(|| app.name.clone())
            } else {
                app.name.clone()
            });
            f.owner_source = Some(source.to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = "app_data".to_string();
            }
            continue;
        }
        if let Some((dtype, owner, conf, source)) = detect_markers(&f.path, &f.name) {
            f.owner_app = Some(owner);
            f.owner_source = Some(source.to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = dtype.to_string();
            }
            continue;
        }
        // Last resort: exe/dll VERSIONINFO inside the folder itself.
        // ProductName is matched against known apps; CompanyName alone
        // still tells who the data belongs to (e.g. "Microsoft").
        if let Some((owner, conf, source)) = version_owner(&f.path, &idx) {
            f.owner_app = Some(owner);
            f.owner_source = Some(source.to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = "app_data".to_string();
            }
            continue;
        }
        // Final fallback: known-publisher database (Microsoft, Adobe,
        // Autodesk, ...). Groups vendor folders under their canonical
        // publisher name even when nothing else identified them. The
        // parent directory name is checked too (e.g. "CameraRaw" under
        // `ProgramData\Adobe`).
        if let Some((name, conf)) = crate::publishers::match_publisher(&f.name, pubs)
            .or_else(|| {
                let parent = f
                    .parent_path
                    .rsplit(['\\', '/'])
                    .next()
                    .unwrap_or("");
                crate::publishers::match_publisher(parent, pubs)
                    .map(|(n, c)| (n, c.saturating_sub(10)))
            })
        {
            f.owner_app = Some(name);
            f.owner_source = Some("publisher_db".to_string());
            if f.confidence < conf {
                f.confidence = conf;
            }
            if f.detected_type == "unknown" {
                f.detected_type = "app_data".to_string();
            }
        }
        // Shared uninstaller caches (InstallShield GUID dirs, WiX/Burn
        // Package Cache) keep their owner attribution - it is needed for
        // after-uninstall leftover cleanup - but they are installer
        // support data, not app data folders.
        if is_installer_helper_path(&f.path) {
            f.detected_type = "installer_data".to_string();
        }
    }
    attribute_system_and_parents(report);
    // Vendor grouping: "NVIDIA App", "NVIDIA FrameView SDK", "NVIDIA
    // Corporation" all roll up under the canonical "NVIDIA" group, same
    // for every known publisher in the database. Unknown owners keep
    // None and group under their app name.
    for f in report.folders.iter_mut() {
        if let Some(owner) = f.owner_app.clone() {
            if let Some((vendor, _)) = crate::publishers::match_publisher(&owner, pubs)
            {
                f.owner_vendor = Some(vendor);
            }
        }
    }
}

/// Owner label for Windows' own folders.
pub const SYSTEM_OWNER: &str = "Windows";

/// Windows system folders: `Some(true)` = system data (children inherit
/// the label), `Some(false)` = structural container (Users, AppData,
/// Program Files...) - labelled "Windows" but children keep their own
/// owners. `None` = not a system path.
pub(crate) fn system_kind(lower: &str) -> Option<bool> {
    let p = lower.trim_end_matches('\\');
    let segs: Vec<&str> = p.split('\\').filter(|s| !s.is_empty()).collect();
    match segs.as_slice() {
        [_, "windows" | "$recycle.bin" | "system volume information" | "recovery"
            | "perflogs" | "$windows.~bt" | "$windows.~ws" | "$winreagent" | "$sysreset"
            | "$getcurrent" | "$extend" | "$windows.~q" | "$av_asw"
            | "windows.old" | "msocache" | "onedrivetemp" | "config.msi" | "efi" | "boot"] => Some(true),
        [_, "program files" | "program files (x86)", "common files", "system" | "microsoft shared" | "services" | "speechengines"] => Some(true),
        [_, "programdata", "microsoft" | "package cache" | "packages"
            | "windows" | "ssh" | "usoshared" | "usoprivate" | "regid.1991-06.com.microsoft"] => Some(true),
        [_, "program files" | "program files (x86)", "windowsapps" | "windows defender"
            | "windows defender advanced threat protection" | "windows mail"
            | "windows media player" | "windows nt" | "windows photo viewer"
            | "windows portable devices" | "windows security" | "windows sidebar"
            | "windowspowershell" | "internet explorer" | "microsoft update health tools"
            | "modifiablewindowsapps" | "reference assemblies" | "msbuild"
            | "uninstall information" | "installshield installation information"] => Some(true),
        [_, "users", _, "appdata", "local", "packages" | "microsoft" | "package cache"
            | "temp" | "connecteddevicesplatform" | "d3dscache" | "crashdumps"
            | "publishers" | "comms" | "history" | "virtualstore" | "microsoft_corporation"] => Some(true),
        [_, "users", _, "appdata", "roaming", "microsoft"] => Some(true),
        [_, "users", _, "appdata", "locallow", "microsoft"] => Some(true),
        [_, "users", "default" | "default user" | "all users"] => Some(true),
        [_, "users"] => Some(false),
        [_, "users", _] => Some(false),
        [_, "users", "public", _] => Some(false),
        [_, "users", _, "appdata"] => Some(false),
        [_, "users", _, "appdata", "local" | "roaming" | "locallow"] => Some(false),
        [_, "users", _, "documents" | "saved games" | "downloads" | "desktop"
            | "pictures" | "music" | "videos" | "favorites" | "links" | "contacts"
            | "searches" | "3d objects" | "onedrive"] => Some(false),
        [_, "users", _, "documents", "my games"] => Some(false),
        [_, "programdata" | "program files" | "program files (x86)"] => Some(false),
        [_, "program files" | "program files (x86)", "common files"] => Some(false),
        _ => None,
    }
}

/// Second pass over a scan report:
/// 1. Windows' own folders and the structural containers get the
///    `SYSTEM_OWNER` label (so they stop showing as "no owner").
/// 2. Any still-ownerless folder inherits the owner of its nearest owned
///    ancestor in the report (`Microsoft Office\root\vfs`,
///    `Eclipse Adoptium\jdk-21`, `Windows Kits\10\Lib`) - except through
///    structural containers, whose children are separate programs.
pub fn attribute_system_and_parents(report: &mut ScanReport) {
    use std::collections::HashMap;
    for f in report.folders.iter_mut() {
        if f.owner_app.is_some() && f.owner_source.as_deref() != Some("publisher_db") {
            continue;
        }
        let lower = f.path.to_lowercase().replace('/', "\\");
        if let Some(inherit) = system_kind(&lower) {
            if f.owner_app.is_some() && !inherit {
                continue;
            }
            f.owner_app = Some(SYSTEM_OWNER.to_string());
            f.owner_source = Some(if inherit { "system" } else { "system_container" }.to_string());
            if f.confidence < 90 {
                f.confidence = 90;
            }
        }
    }
    // Shortest paths first so a parent is resolved before its children.
    let mut order: Vec<usize> = (0..report.folders.len()).collect();
    order.sort_by_key(|&i| report.folders[i].path.len());
    let mut owned: HashMap<String, (String, String, Option<String>)> = HashMap::new();
    for i in order {
        let f = &report.folders[i];
        let key = f.path.trim_end_matches('\\').to_lowercase().replace('/', "\\");
        if let Some(o) = &f.owner_app {
            if f.owner_source.as_deref() != Some("system_container") {
                owned.insert(
                    key,
                    (o.clone(), f.owner_source.clone().unwrap_or_default(), f.owner_vendor.clone()),
                );
            }
            continue;
        }
        let mut cur = key.as_str();
        let mut found: Option<(String, String, Option<String>)> = None;
        while let Some(pos) = cur.rfind('\\') {
            cur = &cur[..pos];
            let l = format!("{cur}\\");
            if system_kind(&l) == Some(false) {
                break;
            }
            if let Some(o) = owned.get(cur) {
                found = Some(o.clone());
                break;
            }
        }
        if let Some((o, src, vendor)) = found {
            let f = &mut report.folders[i];
            f.owner_app = Some(o.clone());
            if f.owner_vendor.is_none() {
                f.owner_vendor = vendor.clone();
            }
            f.owner_source = Some(if src == "system" { "system".into() } else { "parent".into() });
            if f.confidence < 60 {
                f.confidence = 60;
            }
            if f.detected_type == "unknown" {
                f.detected_type = "app_data".to_string();
            }
            owned.insert(key, (o, src, vendor));
        }
    }
}

/// `{GUID}`-style folders inside shared uninstaller caches: InstallShield
/// Installation Information, WiX/Burn Package Cache. These hold the
/// setup/uninstall payload of whatever app installed them - attributed to
/// that app but not "data folders" in the user's sense.
fn is_installer_helper_path(path: &str) -> bool {
    let l = path.to_lowercase().replace('/', "\\");
    l.contains("\\installshield installation information")
        || l.contains("\\package cache\\")
        || l.starts_with("c:\\windows\\installer")
}

/// Reads VERSIONINFO of up to 6 exe/dll files directly inside a folder
/// and turns ProductName into an app match, or falls back to
/// CompanyName as the owner label.
fn version_owner<'a>(path: &str, idx: &[OwnerIdx<'a>]) -> Option<(String, u8, &'static str)> {
    let rd = fs::read_dir(path).ok()?;
    let mut bins: Vec<PathBuf> = Vec::new();
    for e in rd.flatten().take(80) {
        let n = e.file_name().to_string_lossy().to_lowercase();
        if n.ends_with(".exe") || n.ends_with(".dll") {
            bins.push(e.path());
            if bins.len() >= 6 {
                break;
            }
        }
    }
    if bins.is_empty() {
        return None;
    }
    let mut company: Option<String> = None;
    for b in &bins {
        let Some((prod, comp)) = crate::identify::version_info(b) else {
            continue;
        };
        if company.is_none() && !comp.is_empty() {
            company = Some(comp);
        }
        let pn = norm_key(&prod);
        if pn.len() < 4 {
            continue;
        }
        for e in idx {
            if e.norm_name == pn {
                return Some((e.app.name.clone(), 85, "version_info"));
            }
        }
        for e in idx {
            if e.norm_name.len() >= 4 && (pn.contains(&e.norm_name) || e.norm_name.contains(&pn)) {
                return Some((e.app.name.clone(), 60, "version_info_fuzzy"));
            }
        }
    }
    company.map(|c| (c, 40, "version_info_company"))
}
/// One directory entry in an on-demand browse listing (TreeSize-style).
#[derive(serde::Serialize)]
pub struct DirChild {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub modified_at: i64,
    /// Private-folder mode ("count"/"noscan"/"ignore") when the user marked it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private: Option<String>,
    /// Junction/symlink (e.g. a folder moved to another drive).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_link: bool,
}

/// On-demand directory browse: direct children of `path`, subdirectories
/// measured recursively (same read-only walk as the scanner). Symlinks and
/// private children are skipped; private entries inside a measured child
/// are excluded from its size too.
///
/// Directories are measured on up to 8 worker threads in parallel - a
/// drive root like `C:\` holds several huge children (Windows, Users,
/// Program Files) and sequential measurement feels like a hang.
/// `on_dir` fires before each subdirectory measurement starts so the UI
/// can show "measuring X" instead of looking frozen.
pub fn list_children(
    path: &Path,
    private: &HashMap<String, String>,
    on_dir: &(dyn Fn(&Path) + Sync),
) -> Vec<DirChild> {
    let rd = match fs::read_dir(path) {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };
    let mut dirs: Vec<(String, PathBuf, i64)> = Vec::new();
    let mut files: Vec<DirChild> = Vec::new();
    for e in rd.flatten() {
        let ft = match e.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let p = e.path();
        let lower = p.to_string_lossy().to_lowercase();
        if private.contains_key(&lower) {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let modified = e
            .metadata()
            .and_then(|m| m.modified())
            .map(unix_secs)
            .unwrap_or(0);
        if ft.is_dir() {
            dirs.push((name, p, modified));
        } else if ft.is_file() {
            files.push(DirChild {
                name,
                path: p.to_string_lossy().to_string(),
                is_dir: false,
                size_bytes: e.metadata().map(|m| m.len()).unwrap_or(0),
                file_count: 1,
                folder_count: 0,
                modified_at: modified,
                private: None,
                is_link: false,
            });
        }
    }
    // Measure directories in parallel waves of 8 workers.
    const WORKERS: usize = 8;
    let cancel = AtomicBool::new(false);
    let pause = AtomicBool::new(false);
    let mut out: Vec<DirChild> = Vec::with_capacity(dirs.len() + files.len());
    let mut i = 0;
    while i < dirs.len() {
        let chunk = &dirs[i..(i + WORKERS).min(dirs.len())];
        let measured: Vec<Option<DirChild>> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|(name, p, modified)| {
                    s.spawn(|| {
                        on_dir(p);
                        let mut denied = Vec::new();
                        measure_dir(
                            p,
                            private,
                            true,
                            &cancel,
                            &pause,
                            &mut denied,
                            &|_: &Path| {},
                            None,
                        )
                        .map(|s| DirChild {
                            name: name.clone(),
                            path: p.to_string_lossy().to_string(),
                            is_dir: true,
                            size_bytes: s.size,
                            file_count: s.files,
                            folder_count: s.folders,
                            modified_at: *modified,
                            private: None,
                            is_link: false,
                        })
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().ok().flatten())
                .collect()
        });
        out.extend(measured.into_iter().flatten());
        i += WORKERS;
    }
    out.extend(files);
    out.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    out
}

/// Recursive size tree for the WizTree-style treemap: one read-only walk
/// produces every descendant's size at once, so drilling into blocks
/// never needs a second measure.
#[derive(serde::Serialize)]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub children: Vec<TreeNode>,
}

const TREE_MAX_DEPTH: usize = 12;
const TREE_MAX_NODES: usize = 60_000;
/// Hard cap while walking (memory guard); the result is then pruned to
/// TREE_MAX_NODES keeping the biggest blocks, wherever they are.
const TREE_WALK_NODES: usize = 1_500_000;
const TREE_CHILD_CAP: usize = 120;
/// Files smaller than this never become individual treemap blocks - they
/// are just counted into the parent dir's total.
const TREE_MIN_FILE: u64 = 64 * 1024;

/// One recursive pass over `root` building a `TreeNode` hierarchy.
/// Caps: depth 12, ~60000 nodes total, 120 children per dir (the tail is
/// merged into a "…" node so the total stays exact). When the node
/// budget runs out the remaining subtree is still measured - just not
/// itemized. Top-level children are walked in parallel waves of 8 (a
/// drive root like C:\ has several huge subtrees). `on_dir` is throttled
/// to every 64th directory.
pub fn measure_tree(
    root: &Path,
    private: &HashMap<String, String>,
    on_dir: &(dyn Fn(&Path) + Sync),
) -> TreeNode {
    let budget = AtomicUsize::new(TREE_WALK_NODES);
    let tick = AtomicU64::new(0);
    let mut node = TreeNode {
        name: root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| root.to_string_lossy().to_string()),
        path: root.to_string_lossy().to_string(),
        is_dir: true,
        size_bytes: 0,
        children: Vec::new(),
    };
    let rd = match fs::read_dir(root) {
        Ok(r) => r,
        Err(_) => return node,
    };
    let mut dirs: Vec<PathBuf> = Vec::new();
    for e in rd.flatten() {
        let ft = match e.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let p = e.path();
        if ft.is_dir() {
            if is_protected_path(&p)
                || private.contains_key(&p.to_string_lossy().to_lowercase())
            {
                continue;
            }
            dirs.push(p);
        } else if ft.is_file() {
            let len = e.metadata().map(|m| m.len()).unwrap_or(0);
            node.size_bytes += len;
            push_file_node(&mut node, e.file_name(), &p, len, &budget);
        }
    }
    // Walk each top-level child in parallel waves of 8 workers.
    const WORKERS: usize = 8;
    let mut i = 0;
    while i < dirs.len() {
        let chunk = &dirs[i..(i + WORKERS).min(dirs.len())];
        let built: Vec<TreeNode> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|p| s.spawn(|| walk_tree(p, private, 1, &budget, &tick, on_dir)))
                .collect();
            handles
                .into_iter()
                .filter_map(|h| h.join().ok())
                .collect()
        });
        for child in built {
            node.size_bytes += child.size_bytes;
            node.children.push(child);
        }
        i += WORKERS;
    }
    cap_children(&mut node);
    prune_to_biggest(&mut node, TREE_MAX_NODES);
    node
}

/// Keeps about `max` nodes: the biggest ones anywhere in the tree (a
/// child is never bigger than its parent, so the kept set stays
/// connected). A depth-first budget gave everything to the folders
/// walked first (`.cargo`, `.codeium`...) and left big ones like AppData
/// as empty blocks. Removed children become one "…" block so the
/// parent's area stays exact.
fn prune_to_biggest(root: &mut TreeNode, max: usize) {
    fn collect(n: &TreeNode, out: &mut Vec<u64>) {
        for c in &n.children {
            out.push(c.size_bytes);
            collect(c, out);
        }
    }
    let mut sizes = Vec::new();
    collect(root, &mut sizes);
    if sizes.len() <= max {
        return;
    }
    let idx = sizes.len() - max;
    let (_, nth, _) = sizes.select_nth_unstable(idx);
    let nth = *nth;
    // Many equal sizes at the cut (lots of tiny files) would keep far
    // more than `max` - cut just above them instead.
    let at_or_above = sizes.iter().filter(|&&x| x >= nth).count();
    let threshold = if at_or_above > max + max / 5 { nth + 1 } else { nth.max(1) };
    fn prune(n: &mut TreeNode, th: u64) {
        let before = n.children.len();
        let mut dropped = 0u64;
        let mut kept = Vec::with_capacity(before);
        for c in n.children.drain(..) {
            if c.size_bytes >= th {
                kept.push(c);
            } else {
                dropped += c.size_bytes;
            }
        }
        let removed = before - kept.len();
        n.children = kept;
        for c in &mut n.children {
            prune(c, th);
        }
        if removed > 0 && !n.children.is_empty() && dropped > 0 {
            n.children.push(TreeNode {
                name: format!("… +{}", removed),
                path: String::new(),
                is_dir: false,
                size_bytes: dropped,
                children: Vec::new(),
            });
        }
    }
    prune(root, threshold);
}

fn push_file_node(
    node: &mut TreeNode,
    fname: std::ffi::OsString,
    path: &Path,
    len: u64,
    budget: &AtomicUsize,
) {
    if len < TREE_MIN_FILE {
        return;
    }
    if budget
        .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |b| {
            b.checked_sub(1)
        })
        .is_err()
    {
        return;
    }
    node.children.push(TreeNode {
        name: fname.to_string_lossy().to_string(),
        path: path.to_string_lossy().to_string(),
        is_dir: false,
        size_bytes: len,
        children: Vec::new(),
    });
}

/// Keeps the biggest children; merges the tail into a synthetic "…" node
/// so the parent's total stays accurate.
fn cap_children(node: &mut TreeNode) {
    node.children
        .sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    if node.children.len() > TREE_CHILD_CAP {
        let tail = node.children.split_off(TREE_CHILD_CAP - 1);
        let tail_size: u64 = tail.iter().map(|c| c.size_bytes).sum();
        node.children.push(TreeNode {
            name: format!("… +{}", tail.len()),
            path: String::new(),
            is_dir: false,
            size_bytes: tail_size,
            children: Vec::new(),
        });
    }
}

fn walk_tree(
    dir: &Path,
    private: &HashMap<String, String>,
    depth: usize,
    budget: &AtomicUsize,
    tick: &AtomicU64,
    on_dir: &(dyn Fn(&Path) + Sync),
) -> TreeNode {
    let mut node = TreeNode {
        name: dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| dir.to_string_lossy().to_string()),
        path: dir.to_string_lossy().to_string(),
        is_dir: true,
        size_bytes: 0,
        children: Vec::new(),
    };
    // Node budget exhausted: still measure the subtree, just stop
    // recording the individual structure.
    let take = budget
        .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |b| {
            b.checked_sub(1)
        })
        .is_ok();
    if !take || depth >= TREE_MAX_DEPTH {
        let cancel = AtomicBool::new(false);
        let pause = AtomicBool::new(false);
        let mut denied = Vec::new();
        if let Some(s) = measure_dir(
            dir,
            private,
            true,
            &cancel,
            &pause,
            &mut denied,
            &|_: &Path| {},
            None,
        ) {
            node.size_bytes = s.size;
        }
        return node;
    }
    if tick.fetch_add(1, Ordering::Relaxed) % 64 == 0 {
        on_dir(dir);
    }
    let rd = match fs::read_dir(dir) {
        Ok(r) => r,
        Err(_) => return node,
    };
    for e in rd.flatten() {
        let ft = match e.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let p = e.path();
        if ft.is_dir() {
            if is_protected_path(&p)
                || private.contains_key(&p.to_string_lossy().to_lowercase())
            {
                continue;
            }
            let child = walk_tree(&p, private, depth + 1, budget, tick, on_dir);
            node.size_bytes += child.size_bytes;
            node.children.push(child);
        } else if ft.is_file() {
            let len = e.metadata().map(|m| m.len()).unwrap_or(0);
            node.size_bytes += len;
            push_file_node(&mut node, e.file_name(), &p, len, budget);
        }
    }
    cap_children(&mut node);
    node
}

/// Merges an incremental scan into the previous report: entries under the
/// new scan roots replace their stale versions, everything else is kept.
/// Used when a single newly added folder is scanned - a mini-scan must not
/// wipe the user's previous full report.
pub fn merge_reports(prev: ScanReport, new: ScanReport) -> ScanReport {
    let roots: Vec<String> = new
        .targets
        .iter()
        .map(|t| t.trim_end_matches(['\\', '/']).to_lowercase())
        .collect();
    // Entries strictly inside a new scan root are refreshed; an entry that
    // IS the root (e.g. "D:\Games" listed under "D:\") is kept as-is.
    let under_new = |p: &str| {
        let lp = p.trim_end_matches(['\\', '/']).to_lowercase();
        roots
            .iter()
            .any(|r| lp.starts_with(&format!("{}\\", r)))
    };
    let mut folders: Vec<FolderEntry> = prev
        .folders
        .into_iter()
        .filter(|f| !under_new(&f.path))
        .collect();
    folders.extend(new.folders);
    folders.sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    let mut files: Vec<FileEntry> = prev
        .files
        .into_iter()
        .filter(|f| !under_new(&f.path))
        .collect();
    files.extend(new.files);
    files.sort_by_key(|f| std::cmp::Reverse(f.size_bytes));
    let mut targets = prev.targets;
    for tg in &new.targets {
        if !targets.iter().any(|x| x.eq_ignore_ascii_case(tg)) {
            targets.push(tg.clone());
        }
    }
    let mut denied = prev.denied_paths;
    for d in new.denied_paths {
        if !denied.iter().any(|x| x.eq_ignore_ascii_case(&d)) {
            denied.push(d);
        }
    }
    ScanReport {
        folders,
        files,
        targets,
        denied_paths: denied,
        ..new
    }
}

/// Re-checks that every entry path still exists. Entries that vanished get
/// `exists = false` and `note = "Path not found"` instead of disappearing.
pub fn verify_report(report: &mut ScanReport) {
    let now = unix_secs(SystemTime::now());
    for f in &mut report.folders {
        let exists = Path::new(&f.path).exists();
        f.exists = exists;
        f.last_verified_at = now;
        if !exists && f.note.is_none() {
            f.note = Some("Path not found".to_string());
        }
    }
    for f in &mut report.files {
        f.exists = Path::new(&f.path).exists();
        f.last_verified_at = now;
    }
}

#[cfg(test)]
mod zone_tests {
    #[test]
    fn zones() {
        use super::is_zone_container as z;
        assert!(z(r"c:\users\color\appdata\local"));
        assert!(z(r"c:\users\color"));
        assert!(z(r"c:\program files (x86)"));
        assert!(z(r"c:\users\color\documents\my games"));
        assert!(!z(r"c:\users\color\appdata\local\discord"));
        assert!(!z(r"c:\windows"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{create_dir_all, write};

    fn tn(name: &str, size: u64, children: Vec<TreeNode>) -> TreeNode {
        TreeNode { name: name.into(), path: name.into(), is_dir: !children.is_empty(), size_bytes: size, children }
    }

    #[test]
    fn prune_keeps_biggest_blocks_anywhere() {
        // ".cargo" has many small items, "AppData" few big ones: the big
        // ones must survive, the small ones fold into a "…" block.
        let cargo = tn(".cargo", 100, (0..50).map(|i| tn(&format!("c{i}"), 2, vec![])).collect());
        let appdata = tn("AppData", 1000, vec![tn("Local", 600, vec![]), tn("Roaming", 400, vec![])]);
        let mut root = tn("color", 1100, vec![cargo, appdata]);
        prune_to_biggest(&mut root, 6);
        let app = root.children.iter().find(|c| c.name == "AppData").unwrap();
        assert_eq!(app.children.len(), 2);
        let cargo = root.children.iter().find(|c| c.name == ".cargo").unwrap();
        assert!(cargo.children.len() <= 1);
        let sum: u64 = cargo.children.iter().map(|c| c.size_bytes).sum();
        assert!(cargo.children.is_empty() || sum == 100);
    }

    fn build_fixture() -> tempfile::TempDir {
        // %TEMP% itself lives under AppData\Local - the AppData zone
        // rules would fold the fixture's children away, so fixtures go
        // under the crate's target dir instead.
        let tmp = tempfile::Builder::new()
            .prefix("dfm-scan-")
            .tempdir_in(concat!(env!("CARGO_MANIFEST_DIR"), "\\target"))
            .unwrap();
        let root = tmp.path();
        create_dir_all(root.join("Discord/GPUCache")).unwrap();
        write(root.join("Discord/GPUCache/a.bin"), vec![0u8; 1024]).unwrap();
        create_dir_all(root.join("Game/Saved/SaveGames")).unwrap();
        write(root.join("Game/Saved/SaveGames/s1.sav"), vec![0u8; 2048]).unwrap();
        // Sparse 60 MB file - fast to create, big enough for "large files".
        fs::File::create(root.join("big.iso"))
            .unwrap()
            .set_len(60 * 1024 * 1024)
            .unwrap();
        tmp
    }

    #[test]
    fn measures_folder_size_and_counts() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        create_dir_all(root.join("A/B/C")).unwrap();
        write(root.join("A/B/C/f.txt"), b"hello").unwrap();
        write(root.join("A/f2.txt"), b"world!").unwrap();

        let cancel = AtomicBool::new(false);
        let pause = AtomicBool::new(false);
        let mut denied = Vec::new();
        let stats = measure_dir(
            &root.join("A"),
            &HashMap::new(),
            true,
            &cancel,
            &pause,
            &mut denied,
            &|_: &Path| {},
            None,
        )
        .unwrap();
        assert_eq!(stats.size, 11);
        assert_eq!(stats.files, 2);
        assert_eq!(stats.folders, 2);
        assert!(denied.is_empty());
    }

    #[test]
    fn scan_produces_classified_entries() {
        let tmp = build_fixture();
        let cancel = AtomicBool::new(false);
        let pause = AtomicBool::new(false);
        let report = run_scan(
            &[tmp.path().to_string_lossy().to_string()],
            &std::collections::HashMap::new(),
            &std::collections::HashMap::new(),
            &[],
            &cancel,
            &pause,
            |_| {},
        );
        assert!(!report.cancelled);
        assert!(report
            .folders
            .iter()
            .any(|f| f.name == "Discord" || f.detected_type == "unknown"));
        // direct child "Game" is scanned; deeper entries are aggregated into it
        assert!(report.folders.iter().any(|f| f.name == "Game"));
        assert!(report.files.iter().any(|f| f.name == "big.iso"));
    }

    #[test]
    fn scan_can_be_cancelled() {
        let tmp = build_fixture();
        let cancel = AtomicBool::new(true); // cancelled before start
        let pause = AtomicBool::new(false);
        let report = run_scan(
            &[tmp.path().to_string_lossy().to_string()],
            &std::collections::HashMap::new(),
            &std::collections::HashMap::new(),
            &[],
            &cancel,
            &pause,
            |_| {},
        );
        assert!(report.cancelled);
        assert!(report.folders.is_empty());
    }

    fn fe(path: &str, name: &str, parent: &str, size: u64) -> FolderEntry {
        FolderEntry {
            path: path.into(),
            name: name.into(),
            parent_path: parent.into(),
            size_bytes: size,
            file_count: 0,
            folder_count: 0,
            modified_at: 0,
            detected_type: "unknown".into(),
            risk: "yellow".into(),
            owner_app: None,
                    owner_vendor: None,
            owner_source: None,
            confidence: 0,
            is_ignored: false,
            note: None,
            exists: true,
            last_verified_at: 0,
            is_hidden: false,
            first_seen_at: None,
is_new: false,
            created_at: 0,
            is_link: false,
            is_container: false,
        }
    }

    #[test]
    fn merge_keeps_unrelated_and_replaces_rescanned() {
        let prev = ScanReport {
            scan_id: "old".into(),
            targets: vec![r"C:\".into(), r"D:\".into()],
            folders: vec![
                fe(r"C:\Old", "Old", r"C:\", 1),
                fe(r"D:\Games\sub", "sub", r"D:\Games", 9),
            ],
            ..Default::default()
        };
        let new = ScanReport {
            scan_id: "new".into(),
            targets: vec![r"D:\Games".into()],
            folders: vec![fe(r"D:\Games\fresh", "fresh", r"D:\Games", 5)],
            ..Default::default()
        };
        let merged = merge_reports(prev, new);
        // Stale entry under D:\Games replaced, unrelated C:\Old kept.
        assert!(merged.folders.iter().any(|f| f.path == r"C:\Old"));
        assert!(merged.folders.iter().any(|f| f.path == r"D:\Games\fresh"));
        assert!(!merged.folders.iter().any(|f| f.path == r"D:\Games\sub"));
        assert!(merged.targets.iter().any(|t| t == r"D:\Games"));
        assert!(merged.targets.iter().any(|t| t == r"C:\"));
    }

    #[test]
    fn nested_targets_are_deduplicated() {
        let tmp = build_fixture();
        let root = tmp.path().to_string_lossy().to_string();
        let cancel = AtomicBool::new(false);
        let pause = AtomicBool::new(false);
        // The child path is inside the parent - only the parent is scanned.
        let report = run_scan(
            &[root.clone(), format!("{}\\Game", root)],
            &std::collections::HashMap::new(),
            &std::collections::HashMap::new(),
            &[],
            &cancel,
            &pause,
            |_| {},
        );
        assert_eq!(report.targets, vec![root]);
    }

    fn app(name: &str, loc: Option<&str>) -> InstalledApp {
        InstalledApp {
            name: name.to_string(),
            publisher: None,
            version: None,
            install_location: loc.map(|s| s.to_string()),
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "desktop".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        }
    }

    #[test]
    fn enrich_owners_matches_by_name_and_install_location() {
        let mut report = ScanReport {
            folders: vec![
                FolderEntry {
                    path: r"C:\Users\u\AppData\Roaming\Discord".into(),
                    name: "Discord".into(),
                    parent_path: r"C:\Users\u\AppData\Roaming".into(),
                    size_bytes: 0,
                    file_count: 0,
                    folder_count: 0,
                    modified_at: 0,
                    detected_type: "unknown".into(),
                    risk: "yellow".into(),
                    owner_app: None,
                    owner_vendor: None,
                    owner_source: None,
                    confidence: 20,
                    is_ignored: false,
                    note: None,
                    exists: true,
                    last_verified_at: 0,
                    is_hidden: false,
                    first_seen_at: None,
is_new: false,
            created_at: 0,
            is_link: false,
                    is_container: false,
                },
                FolderEntry {
                    path: r"C:\Program Files\Steam\steamapps".into(),
                    name: "steamapps".into(),
                    parent_path: r"C:\Program Files\Steam".into(),
                    size_bytes: 0,
                    file_count: 0,
                    folder_count: 0,
                    modified_at: 0,
                    detected_type: "unknown".into(),
                    risk: "yellow".into(),
                    owner_app: None,
                    owner_vendor: None,
                    owner_source: None,
                    confidence: 20,
                    is_ignored: false,
                    note: None,
                    exists: true,
                    last_verified_at: 0,
                    is_hidden: false,
                    first_seen_at: None,
is_new: false,
            created_at: 0,
            is_link: false,
                    is_container: false,
                },
            ],
            ..Default::default()
        };
        let apps = vec![
            app("Discord", Some(r"C:\Users\u\AppData\Local\Discord")),
            app("Steam", Some(r"C:\Program Files\Steam")),
        ];
        enrich_owners(&mut report, &apps, &[]);
        assert_eq!(report.folders[0].owner_app.as_deref(), Some("Discord"));
        assert_eq!(report.folders[0].detected_type, "app_data");
        assert_eq!(report.folders[1].owner_app.as_deref(), Some("Steam"));
    }

    #[test]
    fn enrich_owners_never_touches_red_entries() {
        let mut report = ScanReport {
            folders: vec![FolderEntry {
                path: r"C:\Windows".into(),
                name: "Windows".into(),
                parent_path: r"C:\".into(),
                size_bytes: 0,
                file_count: 0,
                folder_count: 0,
                modified_at: 0,
                detected_type: "system_area".into(),
                risk: "red".into(),
                owner_app: None,
                    owner_vendor: None,
                owner_source: None,
                confidence: 99,
                is_ignored: false,
                note: None,
                exists: true,
                last_verified_at: 0,
                is_hidden: false,
                first_seen_at: None,
is_new: false,
            created_at: 0,
            is_link: false,
                is_container: false,
            }],
            ..Default::default()
        };
        let apps = vec![app("Windows Tools", None)];
        enrich_owners(&mut report, &apps, &[]);
        // Never attributed to an installed app - only the system label.
        assert_eq!(report.folders[0].owner_app.as_deref(), Some(SYSTEM_OWNER));
        assert_eq!(report.folders[0].owner_source.as_deref(), Some("system"));
    }

    #[test]
    fn system_and_parent_attribution() {
        let mk = |p: &str, owner: Option<&str>| {
            let mut f = fe(p, p.rsplit('\\').next().unwrap(), &p[..p.rfind('\\').unwrap()], 1);
            f.owner_app = owner.map(String::from);
            f.owner_source = owner.map(|_| "rules".to_string());
            f
        };
        let mut report = ScanReport {
            folders: vec![
                mk(r"C:\Program Files", None),
                mk(r"C:\Program Files\Eclipse Adoptium", Some("Eclipse Adoptium")),
                mk(r"C:\Program Files\Eclipse Adoptium\jdk-21", None),
                mk(r"C:\Program Files\Eclipse Adoptium\jdk-21\lib", None),
                mk(r"C:\Program Files\Unknown Thing", None),
                mk(r"C:\Users\jan\AppData\Local\Temp", None),
                mk(r"C:\Users\jan\Desktop", None),
            ],
            ..Default::default()
        };
        attribute_system_and_parents(&mut report);
        let o = |i: usize| report.folders[i].owner_app.clone();
        assert_eq!(o(0).as_deref(), Some(SYSTEM_OWNER));
        assert_eq!(o(2).as_deref(), Some("Eclipse Adoptium"));
        assert_eq!(o(3).as_deref(), Some("Eclipse Adoptium"));
        // Children of a structural container never inherit its label.
        assert_eq!(o(4), None);
        assert_eq!(o(5).as_deref(), Some(SYSTEM_OWNER));
        assert_eq!(report.folders[6].owner_source.as_deref(), Some("system_container"));
    }
}
