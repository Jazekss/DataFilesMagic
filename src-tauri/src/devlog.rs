//! Test/diagnostic log: every action and result goes to
//! `<data_dir>/logs/dfm-YYYY-MM-DD.log` (plain text, one line per event)
//! so a test session can be reviewed afterwards. Frontend events (IPC
//! calls, clicks, page changes, JS errors) arrive through `dev_log`.
//! Toggle: setting `devLog` ("0" = off, default on). Keeps 14 days.

use parking_lot::Mutex;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

static ENABLED: AtomicBool = AtomicBool::new(false);
static DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
static FILE: Mutex<Option<(String, std::fs::File)>> = Mutex::new(None);

const KEEP_DAYS: usize = 14;
/// Longest single message written (long JSON payloads are cut).
const MAX_MSG: usize = 4000;

pub fn init(data_dir: &Path, enabled: bool) {
    let dir = data_dir.join("logs");
    let _ = std::fs::create_dir_all(&dir);
    prune(&dir);
    *DIR.lock() = Some(dir);
    ENABLED.store(enabled, Ordering::Relaxed);
    if enabled {
        log("INFO", "app", &format!(
            "=== session start · v{} · {} {} ===",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
    }
    // Panics end up in the log too (the app may still keep running).
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log("PANIC", "rust", &info.to_string());
        prev(info);
    }));
}

pub fn set_enabled(on: bool) {
    if on && !ENABLED.load(Ordering::Relaxed) {
        ENABLED.store(true, Ordering::Relaxed);
        log("INFO", "app", "=== test log enabled ===");
    } else if !on {
        log("INFO", "app", "=== test log disabled ===");
        ENABLED.store(false, Ordering::Relaxed);
    }
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn dir() -> Option<PathBuf> {
    DIR.lock().clone()
}

/// Today's log file path.
pub fn current_file() -> Option<PathBuf> {
    dir().map(|d| d.join(format!("dfm-{}.log", chrono::Local::now().format("%Y-%m-%d"))))
}

pub fn log(level: &str, area: &str, msg: &str) {
    if !ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let Some(dir) = dir() else { return };
    let now = chrono::Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let mut msg = msg.replace('\r', "").replace('\n', " ⏎ ");
    if msg.len() > MAX_MSG {
        let mut cut = MAX_MSG;
        while !msg.is_char_boundary(cut) {
            cut -= 1;
        }
        msg.truncate(cut);
        msg.push_str(" …[cut]");
    }
    let line = format!(
        "{} [{:<5}] {:<10} {}\n",
        now.format("%H:%M:%S%.3f"),
        level,
        area,
        msg
    );
    let mut g = FILE.lock();
    if g.as_ref().map(|(d, _)| d != &day).unwrap_or(true) {
        let path = dir.join(format!("dfm-{}.log", day));
        match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            Ok(f) => *g = Some((day, f)),
            Err(_) => return,
        }
    }
    if let Some((_, f)) = g.as_mut() {
        let _ = f.write_all(line.as_bytes());
        let _ = f.flush();
    }
}

fn prune(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut logs: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .map(|n| {
                    let n = n.to_string_lossy();
                    n.starts_with("dfm-") && n.ends_with(".log")
                })
                .unwrap_or(false)
        })
        .collect();
    logs.sort();
    if logs.len() > KEEP_DAYS {
        for p in &logs[..logs.len() - KEEP_DAYS] {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// `log!` shorthand for backend call sites: `dlog!("INFO", "scan", "...{}", x)`.
#[macro_export]
macro_rules! dlog {
    ($lvl:expr, $area:expr, $($arg:tt)*) => {
        if $crate::devlog::enabled() {
            $crate::devlog::log($lvl, $area, &format!($($arg)*));
        }
    };
}
