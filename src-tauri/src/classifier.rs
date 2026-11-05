use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Risk {
    Green,
    Yellow,
    Red,
}

impl Risk {
    pub fn as_str(&self) -> &'static str {
        match self {
            Risk::Green => "green",
            Risk::Yellow => "yellow",
            Risk::Red => "red",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Classification {
    pub detected_type: String,
    pub risk: Risk,
    pub confidence: u8,
    pub owner_app: Option<String>,
}

/// Normalizes a path to lowercase with forward slashes for matching.
fn norm(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_lowercase()
}

fn norm_str(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

/// Path fragments that mark a location as protected / do-not-touch.
/// Matched against the normalized (lowercase, `/`-separated) full path.
const PROTECTED_PREFIXES: &[&str] = &[
    "c:/windows",
    "c:/program files/windowsapps",
    "c:/programdata/microsoft",
    "c:/$recycle.bin",
    "c:/system volume information",
    "c:/recovery",
    "c:/boot",
    "c:/efi",
    "c:/program files/common files/system",
];

/// Path fragments matched anywhere in the normalized path -> protected.
const PROTECTED_CONTAINS: &[&str] = &[
    "/appdata/local/packages",
    "/google/chrome/user data",
    "/microsoft/edge/user data",
    "/bravesoftware/brave-browser/user data",
    "/mozilla/firefox/profiles",
    "/opera software/opera",
    "/vivaldi/user data",
    "/programdata/avast",
    "/programdata/avg",
    "/programdata/bitdefender",
    "/programdata/kaspersky",
    "/programdata/malwarebytes",
    "/programdata/mcafee",
    "/programdata/norton",
    "/programdata/sophos",
    "/programdata/eset",
    "/programdata/checkpoint",
    "/drivers/",
    "/driverstore/",
];

/// Exact folder names (lowercase) that are safe-to-clean cache/temp/log style dirs.
fn green_name(name: &str) -> Option<(&'static str, u8)> {
    let n = name.trim().to_lowercase();
    let hit = match n.as_str() {
        "cache" | "caches" | ".cache" | "cacheddata" => ("cache", 85),
        "gpu cache" | "gpucache" => ("gpu_cache", 90),
        "code cache" | "code_cache" => ("code_cache", 90),
        "shadercache" | "shader cache" | "dxcache" | "glcache" | "computecache" | "d3dscache" => {
            ("shader_cache", 88)
        }
        "temp" | "tmp" | ".tmp" | "temporary files" => ("temp", 85),
        "logs" | "log" | "_logs" => ("logs", 85),
        "crashpad" | "crashdumps" | "crash dumps" | "crashreports" => ("crash_dumps", 90),
        "webcache" | "htmlcache" | "browsermetrics" => ("browser_cache", 88),
        "service worker" | "cachestorage" => ("browser_cache", 80),
        "pip-cache" | "npm-cache" | "_cacache" => ("package_cache", 88),
        "__pycache__" | ".pytest_cache" | ".mypy_cache" | ".ruff_cache" => ("build_cache", 85),
        "node_modules/.cache" => ("build_cache", 85),
        "launcher_cache" | "launchercache" => ("launcher_cache", 85),
        "mediate cache" | "cache_db" => ("launcher_cache", 80),
        _ => return None,
    };
    Some(hit)
}

fn yellow_name(name: &str) -> Option<(&'static str, u8)> {
    let n = name.trim().to_lowercase();
    let hit = match n.as_str() {
        "savegames" | "saved games" | "saves" | "save" | "savegames backup" => ("saves", 90),
        "downloads" | "download" => ("downloads", 85),
        "my games" => ("game_data", 80),
        "local storage" | "session storage" | "indexeddb" | "localstorage" => ("app_user_data", 72),
        "profiles" | "profile" => ("app_user_data", 65),
        "user data" => ("app_user_data", 70),
        "dumps" => ("dumps", 60),
        "backup" | "backups" => ("backup", 70),
        ".continue" => ("tool_data", 70),
        _ => return None,
    };
    Some(hit)
}

/// Known owner-app names detected from ancestor folder names.
fn owner_from_path(path: &Path) -> Option<String> {
    const KNOWN: &[(&str, &str)] = &[
        ("discord", "Discord"),
        ("steam", "Steam"),
        ("steamapps", "Steam"),
        ("epicgameslauncher", "Epic Games Launcher"),
        ("epic games launcher", "Epic Games Launcher"),
        ("githubdesktop", "GitHub Desktop"),
        ("github desktop", "GitHub Desktop"),
        ("vortex", "Vortex"),
        ("utorrent", "uTorrent"),
        ("utorrentpro", "uTorrent"),
        ("chrome", "Google Chrome"),
        ("edge", "Microsoft Edge"),
        ("firefox", "Mozilla Firefox"),
        ("spotify", "Spotify"),
        ("slack", "Slack"),
        ("code", "VS Code"),
        ("obs-studio", "OBS Studio"),
        ("obsidian", "Obsidian"),
        ("renpy", "Ren'Py"),
        ("gog galaxy", "GOG Galaxy"),
        ("gog", "GOG"),
        ("nvidia", "NVIDIA"),
        ("starfell", "Starfell"),
        ("starsector", "Starsector"),
        ("npm", "npm"),
        ("cargo", "Rust"),
        ("pyenv", "pyenv"),
        ("nvm", "nvm"),
        ("tauri", "Tauri"),
        // Known developer tools / dotfile folders (offline rules).
        (".vscode", "Visual Studio Code"),
        (".windsurf", "Windsurf"),
        ("windsurf - next", "Windsurf"),
        (".gradle", "Gradle"),
        (".cargo", "Rust"),
        (".rustup", "Rust toolchain"),
        ("uv", "Astral uv"),
        ("ollama", "Ollama"),
        (".codeium", "Codeium"),
        (".codex", "OpenAI Codex"),
        ("lmstudio", "LM Studio"),
        (".lmstudio", "LM Studio"),
        ("composer", "Composer"),
        ("npm-cache", "npm"),
        ("pnpm-store", "pnpm"),
        ("pip", "Python/pip"),
        ("microsoft", "Microsoft"),
    ];
    let lower = norm(path);
    for (needle, label) in KNOWN {
        for part in lower.split('/') {
            if part == *needle {
                return Some((*label).to_string());
            }
        }
    }
    None
}

/// Unreal-style pattern: <Game>/Saved/<SaveGames|Logs|Crashes|...>
fn unreal_pattern(path: &Path, name: &str) -> Option<(String, Risk, u8, Option<String>)> {
    let parent = path.parent()?;
    if !parent
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case("saved"))
        .unwrap_or(false)
    {
        return None;
    }
    let game = parent
        .parent()
        .and_then(|g| g.file_name())
        .map(|n| n.to_string_lossy().to_string());
    let n = name.to_lowercase();
    let (t, risk, conf) = match n.as_str() {
        "savegames" => ("unreal_saves", Risk::Yellow, 90),
        "logs" => ("unreal_logs", Risk::Green, 90),
        "crashes" | "crashreports" => ("unreal_crashes", Risk::Green, 90),
        "config" => ("unreal_config", Risk::Yellow, 75),
        "webcache" | "shadercache" => ("unreal_cache", Risk::Green, 85),
        _ => ("unreal_data", Risk::Yellow, 60),
    };
    Some((t.to_string(), risk, conf, game))
}

/// Unity-style pattern: AppData/LocalLow/<Publisher>/<Game>
fn unity_pattern(path: &Path) -> Option<(String, Risk, u8, Option<String>)> {
    let lower = norm(path);
    let idx = lower.find("/locallow/")?;
    let rest = &lower[idx + "/locallow/".len()..];
    let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() == 2 {
        let game = path.file_name().map(|n| n.to_string_lossy().to_string());
        let publisher = parts.first().map(|s| s.to_string());
        let owner = match (publisher, game.clone()) {
            (Some(p), Some(g)) => Some(format!("{} / {}", title_case(&p), g)),
            _ => game,
        };
        return Some(("unity_game_data".to_string(), Risk::Yellow, 75, owner));
    }
    None
}

/// Ren'Py saves: Roaming/RenPy/<game-or-id>
fn renpy_pattern(path: &Path) -> Option<(String, Risk, u8, Option<String>)> {
    let parent = path.parent()?;
    if !parent
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case("renpy"))
        .unwrap_or(false)
    {
        return None;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let owner = name.split('-').next().map(|s| s.to_string()).or(None);
    Some(("renpy_saves".to_string(), Risk::Yellow, 90, owner))
}

fn title_case(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Returns true when a path falls under a protected (RED) location.
/// `X:/$Something...` - drive-root folders starting with `$` are Windows'
/// own ($SysReset, $Windows.~WS / ~BT, $WinREAgent, $GetCurrent,
/// $Recycle.Bin, $Extend) on every drive, together with their contents.
fn dollar_root(p: &str) -> bool {
    let mut it = p.split('/');
    let drive = it.next().unwrap_or("");
    drive.len() == 2 && drive.ends_with(':') && it.next().map(|s| s.starts_with('$')).unwrap_or(false)
}

pub fn is_protected_path(path: &Path) -> bool {
    let p = norm(path);
    if dollar_root(&p) {
        return true;
    }
    for prefix in PROTECTED_PREFIXES {
        if p == *prefix || p.starts_with(&format!("{}/", prefix)) {
            return true;
        }
    }
    PROTECTED_CONTAINS.iter().any(|frag| p.contains(frag))
}

pub fn is_protected_str(path: &str) -> bool {
    let p = norm_str(path);
    if dollar_root(&p) {
        return true;
    }
    for prefix in PROTECTED_PREFIXES {
        if p == *prefix || p.starts_with(&format!("{}/", prefix)) {
            return true;
        }
    }
    PROTECTED_CONTAINS.iter().any(|frag| p.contains(frag))
}

/// Classifies a filesystem entry. Directories only - files are not classified.
pub fn classify(path: &Path, name: &str) -> Classification {
    if is_protected_path(path) {
        return Classification {
            detected_type: "protected_system".to_string(),
            risk: Risk::Red,
            confidence: 100,
            owner_app: None,
        };
    }

    if let Some((t, risk, conf, owner)) = unreal_pattern(path, name) {
        return Classification {
            detected_type: t,
            risk,
            confidence: conf,
            owner_app: owner.or_else(|| owner_from_path(path)),
        };
    }
    if let Some((t, risk, conf, owner)) = renpy_pattern(path) {
        return Classification {
            detected_type: t,
            risk,
            confidence: conf,
            owner_app: owner,
        };
    }
    if let Some((t, risk, conf, owner)) = unity_pattern(path) {
        return Classification {
            detected_type: t,
            risk,
            confidence: conf,
            owner_app: owner,
        };
    }
    // Installer payload caches look like "cache" but are NOT disposable:
    // Package Cache (WiX/Burn, Intel) holds the setup files uninstall and
    // repair need; Adobe SLCache holds licensing. Never green.
    {
        let l = name.to_lowercase();
        if l.contains("package cache") || l == "slcache" || l == "msocache" || l == "installer cache" {
            return Classification {
                detected_type: "installer_data".to_string(),
                risk: Risk::Yellow,
                confidence: 90,
                owner_app: owner_from_path(path),
            };
        }
    }
    if let Some((t, conf)) = green_name(name) {
        return Classification {
            detected_type: t.to_string(),
            risk: Risk::Green,
            confidence: conf,
            owner_app: owner_from_path(path),
        };
    }
    // Names merely containing "cache" (but not an exact hit above).
    if name.to_lowercase().contains("cache") {
        return Classification {
            detected_type: "cache".to_string(),
            risk: Risk::Green,
            confidence: 70,
            owner_app: owner_from_path(path),
        };
    }
    if let Some((t, conf)) = yellow_name(name) {
        return Classification {
            detected_type: t.to_string(),
            risk: Risk::Yellow,
            confidence: conf,
            owner_app: owner_from_path(path),
        };
    }

    Classification {
        detected_type: "unknown".to_string(),
        risk: Risk::Yellow,
        confidence: 20,
        owner_app: owner_from_path(path),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn cls(p: &str) -> Classification {
        let path = PathBuf::from(p);
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        classify(&path, &name)
    }

    #[test]
    fn dollar_root_folders_are_protected() {
        for p in [r"C:\$SysReset", r"C:\$Windows.~WS\Sources", r"D:\$RECYCLE.BIN", r"C:\$WinREAgent"] {
            assert_eq!(cls(p).risk, Risk::Red, "expected RED for {}", p);
        }
        assert_ne!(cls(r"C:\Users\demo\$money").risk, Risk::Red);
    }

    #[test]
    fn green_cache_family() {
        for p in [
            r"C:\Users\demo\AppData\Local\Discord\GPUCache",
            r"C:\Users\demo\AppData\Local\Google\Chrome\Cache",
            r"C:\Users\demo\AppData\Local\Temp",
            r"C:\Users\demo\AppData\Local\Crashpad",
            r"C:\Users\demo\AppData\Roaming\app\Code Cache",
            r"C:\Users\demo\.cache",
            r"D:\proj\__pycache__",
        ] {
            let c = cls(p);
            assert_eq!(c.risk, Risk::Green, "expected GREEN for {}", p);
        }
    }

    #[test]
    fn yellow_saves_and_user_data() {
        for p in [
            r"C:\Users\demo\Saved Games",
            r"C:\Users\demo\Downloads",
            r"C:\Users\demo\AppData\Roaming\RenPy\lakeside-1489231",
            r"C:\Users\demo\AppData\LocalLow\Example Studio\Example Game",
            r"C:\Users\demo\AppData\Local\SomeGame\Saved\SaveGames",
            r"C:\Users\demo\Documents\My Games",
        ] {
            let c = cls(p);
            assert_eq!(c.risk, Risk::Yellow, "expected YELLOW for {}", p);
        }
    }

    #[test]
    fn red_system_areas() {
        for p in [
            r"C:\Windows",
            r"C:\Windows\System32",
            r"C:\Windows\WinSxS",
            r"C:\Windows\Installer",
            r"C:\Program Files\WindowsApps",
            r"C:\ProgramData\Microsoft",
            r"C:\Users\demo\AppData\Local\Packages",
            r"C:\Users\demo\AppData\Local\Packages\SomeApp_1.0",
            r"C:\Users\demo\AppData\Local\Google\Chrome\User Data\Default",
        ] {
            let c = cls(p);
            assert_eq!(c.risk, Risk::Red, "expected RED for {}", p);
            assert!(is_protected_str(p));
        }
    }

    #[test]
    fn unreal_owner_detection() {
        let c = cls(r"C:\Users\demo\AppData\Local\Starfell\Saved\SaveGames");
        assert_eq!(c.detected_type, "unreal_saves");
        assert_eq!(c.owner_app.as_deref(), Some("Starfell"));
    }

    #[test]
    fn renpy_owner_detection() {
        let c = cls(r"C:\Users\demo\AppData\Roaming\RenPy\lakeside-1489231");
        assert_eq!(c.detected_type, "renpy_saves");
        assert_eq!(c.owner_app.as_deref(), Some("lakeside"));
    }

    #[test]
    fn dev_tool_offline_rules() {
        for (p, owner) in [
            (r"C:\Users\demo\.vscode", "Visual Studio Code"),
            (r"C:\Users\demo\.windsurf", "Windsurf"),
            (r"C:\Users\demo\.gradle", "Gradle"),
            (r"C:\Users\demo\.cargo", "Rust"),
            (r"C:\Users\demo\.rustup", "Rust toolchain"),
            (r"C:\Users\demo\AppData\Local\Programs\uv", "Astral uv"),
            (r"C:\Users\demo\.codex", "OpenAI Codex"),
            (r"C:\Users\demo\.codeium", "Codeium"),
            (r"C:\Users\demo\Ollama", "Ollama"),
            (r"C:\ProgramData\NVIDIA", "NVIDIA"),
        ] {
            let c = cls(p);
            assert_eq!(c.owner_app.as_deref(), Some(owner), "owner for {}", p);
        }
    }

    #[test]
    fn continue_is_tool_data_not_game() {
        let c = cls(r"C:\Users\demo\.continue");
        assert_eq!(c.detected_type, "tool_data");
        assert!(!c.detected_type.contains("game"));
    }

    #[test]
    fn unknown_is_low_confidence_yellow() {
        let c = cls(r"X:\Apps\zz_tmp_build");
        // "zz_tmp_build" does not match a rule -> unknown/yellow
        assert_eq!(c.risk, Risk::Yellow);
        assert!(c.confidence <= 40);
    }
}
