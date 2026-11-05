//! Portable app/game discovery + background online identification.
//!
//! Portable = a folder with a plausible main executable that no
//! installer/launcher knows about (not under any registry/Steam/Epic
//! install location). Typical roots (`X:\Games`, `X:\Portable`, ...) on
//! every fixed drive are probed one level deep, plus user-added roots.
//!
//! Online identification sends ONLY a cleaned folder/product name (never
//! a path or user name) to the public Steam store search and Wikipedia
//! search APIs - no API key needed. Results are cached in the settings
//! table so each name is asked once. Can be turned off in Settings.

use crate::types::InstalledApp;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct PortableFound {
    pub path: String,
    pub folder: String,
    pub name: String,
    pub publisher: Option<String>,
    pub is_game: bool,
    pub size_bytes: u64,
    pub main_exe: Option<String>,
    /// version-info | steam | manifest | markers | none
    pub via: String,
    pub confidence: u8,
}

const ROOT_NAMES: &[&str] = &[
    "Games", "Game", "Spēles", "Speles", "Игры", "GOG Games", "Portable", "PortableApps",
    "Portable Apps", "Apps", "Tools", "Programs", "Programmas", "Soft", "Software",
];

fn lc(p: &str) -> String {
    p.trim_end_matches(['\\', '/']).to_lowercase().replace('/', "\\")
}

pub fn candidate_roots(extra: &[String]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for d in b'C'..=b'Z' {
        let drive = format!("{}:\\", d as char);
        if !Path::new(&drive).exists() {
            continue;
        }
        for n in ROOT_NAMES {
            let p = PathBuf::from(format!("{}{}", drive, n));
            if p.is_dir() {
                out.push(p);
            }
        }
    }
    for e in extra {
        let p = PathBuf::from(e.trim_end_matches(['\\', '/']));
        if p.is_dir() && !out.iter().any(|o| lc(&o.to_string_lossy()) == lc(e)) {
            out.push(p);
        }
    }
    out
}

fn known_install(path: &str, installs: &[String]) -> bool {
    let p = lc(path);
    installs.iter().any(|i| {
        !i.is_empty() && (p == *i || p.starts_with(&format!("{}\\", i)) || i.starts_with(&format!("{}\\", p)))
    })
}

/// Probes the candidate roots (one level) for unregistered apps/games.
pub fn discover(apps: &[InstalledApp], extra_roots: &[String]) -> Vec<PortableFound> {
    let installs: Vec<String> = apps
        .iter()
        .filter_map(|a| a.install_location.as_deref())
        .map(lc)
        .filter(|s| s.len() > 3)
        .collect();
    let mut out = Vec::new();
    for root in candidate_roots(extra_roots) {
        let Ok(rd) = std::fs::read_dir(&root) else {
            continue;
        };
        // A user root that itself is an app folder (exe inside) counts too.
        let mut dirs: Vec<PathBuf> = rd
            .flatten()
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
            .map(|e| e.path())
            .take(300)
            .collect();
        if crate::identify::pick_main_exe(&root).is_some() {
            dirs = vec![root.clone()];
        }
        for d in dirs {
            let ds = d.to_string_lossy().to_string();
            if known_install(&ds, &installs) || crate::classifier::is_protected_path(&d) {
                continue;
            }
            let lname = lc(&ds);
            if lname.contains("\\steamapps") || lname.ends_with("\\steamlibrary") {
                continue;
            }
            let ids = crate::identify::identify_folders(&[ds.clone()]);
            let Some(id) = ids.into_iter().next() else {
                continue;
            };
            // Needs a runnable entry point (or strong game markers) -
            // otherwise it is just a data folder.
            let score = crate::gamedetect::dir_game_score(&d);
            if id.main_exe.is_none() && score < 50 {
                continue;
            }
            let folder = d
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let is_game = id.kind == "game"
                || score >= 50
                || crate::gamedetect::path_looks_gameish(&ds);
            // Version-info names of games are often middleware/bootstrap
            // binaries ("BootstrapPackagedGame", "NVIDIA DLSS") - keep the
            // product name only when it shares a word with the folder name,
            // otherwise use the cleaned folder name (online lookup refines).
            let product = id.product_name.clone().filter(|s| !s.trim().is_empty());
            let folder_clean = clean_name(&folder);
            let (name, conf) = match product {
                Some(p) if shares_word(&p, &folder) && !is_middleware(&p) => (p, id.confidence),
                _ => (
                    if folder_clean.is_empty() { folder.clone() } else { folder_clean },
                    id.confidence.min(40),
                ),
            };
            out.push(PortableFound {
                path: ds,
                name,
                folder,
                publisher: id.publisher,
                is_game,
                size_bytes: 0,
                main_exe: id.main_exe,
                via: id.via,
                confidence: conf,
            });
        }
    }
    out
}

fn words(s: &str) -> Vec<String> {
    clean_name(s)
        .split_whitespace()
        .map(norm)
        .filter(|w| w.len() >= 3)
        .collect()
}

fn shares_word(a: &str, b: &str) -> bool {
    let (wa, wb) = (words(a), words(b));
    let (na, nb) = (norm(a), norm(b));
    wa.iter().any(|w| wb.contains(w))
        || (na.len() >= 4 && nb.contains(&na))
        || (nb.len() >= 4 && na.contains(&nb))
}

fn is_middleware(p: &str) -> bool {
    let l = p.to_lowercase();
    [
        "bootstrap", "nvidia", "dlss", "unreal", "unity", "crash", "redistributable",
        "directx", "easyanticheat", "battleye", "launcher", "cef", "electron", "setup",
        "installer", "helper", "updater",
    ]
    .iter()
    .any(|k| l.contains(k))
}

// ---------------------------------------------------------------- online

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineHit {
    pub query: String,
    pub title: String,
    /// game | app | unknown
    pub kind: String,
    /// steam | wikipedia | none
    pub source: String,
    pub url: Option<String>,
    pub confidence: u8,
}

/// "Hollow.Knight.v1.5.78-GOG" -> "Hollow Knight"; "DarkSoulsIII" -> "Dark Souls III".
pub fn clean_name(raw: &str) -> String {
    let mut s = String::new();
    let chars: Vec<char> = raw.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let c = if "._-[](),".contains(c) { ' ' } else { c };
        if i > 0 && c.is_uppercase() && chars[i - 1].is_lowercase() {
            s.push(' ');
        }
        s.push(c);
    }
    let drop = ["gog", "repack", "portable", "x64", "x86", "win64", "win32", "build", "fitgirl", "dodi", "codex", "plaza", "steamrip", "multi", "setup"];
    let words: Vec<&str> = s
        .split_whitespace()
        .take_while(|w| {
            let l = w.to_lowercase();
            // stop at version tokens: v1, v1 5, 1.2.3, build numbers
            !(l.starts_with('v') && l[1..].chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false))
        })
        .filter(|w| !drop.contains(&w.to_lowercase().as_str()))
        .filter(|w| !(w.len() >= 4 && w.chars().all(|c| c.is_ascii_digit())))
        .collect();
    words.join(" ").trim().to_string()
}

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn similar(a: &str, b: &str) -> bool {
    let (a, b) = (norm(a), norm(b));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let (s, l) = if a.len() < b.len() { (&a, &b) } else { (&b, &a) };
    s.len() >= 4 && l.contains(s.as_str()) && s.len() * 10 >= l.len() * 6
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

#[derive(Deserialize)]
struct RawHit {
    q: String,
    src: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    id: Option<serde_json::Value>,
    #[serde(default)]
    snippet: String,
}

/// One PowerShell process for the whole batch (no extra HTTP crate).
fn fetch_raw(queries: &[String]) -> Vec<RawHit> {
    if queries.is_empty() {
        return Vec::new();
    }
    let list = std::env::temp_dir().join(format!("dfm-online-{}.txt", std::process::id()));
    if std::fs::write(&list, queries.join("\n").as_bytes()).is_err() {
        return Vec::new();
    }
    let script = format!(
        r#"$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$h=@{{'User-Agent'='DataFilesMagic/0.2'}}
Get-Content -LiteralPath '{}' -Encoding UTF8 | Where-Object {{ $_.Trim() }} | ForEach-Object {{
  $q=[string]$_; $e=[uri]::EscapeDataString($q)
  try {{
    $r=Invoke-RestMethod -Headers $h -TimeoutSec 8 -Uri "https://store.steampowered.com/api/storesearch/?term=$e&l=english&cc=US"
    if ($r.items -and $r.items.Count -gt 0) {{ $i=$r.items[0]; [pscustomobject]@{{q=$q;src='steam';title=$i.name;id=$i.id}} | ConvertTo-Json -Compress; return }}
  }} catch {{}}
  try {{
    $w=Invoke-RestMethod -Headers $h -TimeoutSec 8 -Uri "https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&format=json&srsearch=$e"
    $s=$w.query.search | Select-Object -First 1
    if ($s) {{ [pscustomobject]@{{q=$q;src='wikipedia';title=$s.title;snippet=$s.snippet}} | ConvertTo-Json -Compress; return }}
  }} catch {{}}
  [pscustomobject]@{{q=$q;src='none'}} | ConvertTo-Json -Compress
}}"#,
        list.to_string_lossy().replace('\'', "''")
    );
    let out = hidden(Command::new("powershell").args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ]))
    .output();
    let _ = std::fs::remove_file(&list);
    let Ok(out) = out else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| serde_json::from_str::<RawHit>(l.trim().trim_start_matches('\u{feff}')).ok())
        .collect()
}

fn interpret(raw: RawHit) -> OnlineHit {
    let mut hit = OnlineHit {
        query: raw.q.clone(),
        title: String::new(),
        kind: "unknown".into(),
        source: raw.src.clone(),
        url: None,
        confidence: 0,
    };
    match raw.src.as_str() {
        "steam" if similar(&raw.q, &raw.title) => {
            hit.title = raw.title;
            hit.kind = "game".into();
            hit.confidence = 85;
            hit.url = raw
                .id
                .map(|i| format!("https://store.steampowered.com/app/{}", i.to_string().trim_matches('"')));
        }
        "wikipedia" if similar(&raw.q, &raw.title) || norm(&raw.title).starts_with(&norm(&raw.q)) => {
            let sn = raw.snippet.to_lowercase();
            hit.kind = if sn.contains("video game") || sn.contains("game developed") || sn.contains("role-playing") || sn.contains("shooter") {
                "game"
            } else if ["software", "application", "program", "utility", "editor", "browser", "emulator", "tool"]
                .iter()
                .any(|k| sn.contains(k))
            {
                "app"
            } else {
                "unknown"
            }
            .into();
            hit.url = Some(format!(
                "https://en.wikipedia.org/wiki/{}",
                raw.title.replace(' ', "_")
            ));
            hit.title = raw.title;
            hit.confidence = if hit.kind == "unknown" { 30 } else { 60 };
        }
        _ => hit.source = "none".into(),
    }
    hit
}

/// Looks names up online, using/refreshing the cache in `db`.
/// Names that say nothing about a program ("New folder", "Backup", "Old",
/// "2024"...): searching them online only finds random pages.
pub fn is_generic_name(q: &str) -> bool {
    const GENERIC: &[&str] = &[
        "new folder", "jauna mape", "новая папка", "neuer ordner", "nouveau dossier", "nowy folder",
        "folder", "mape", "temp", "tmp", "test", "tests", "backup", "backups", "old", "new",
        "copy", "kopija", "data", "files", "file", "misc", "stuff", "other", "various", "archive",
        "archives", "downloads", "download", "documents", "docs", "images", "image", "pictures",
        "photos", "photo", "video", "videos", "movies", "music", "audio", "media", "work", "projects",
        "project", "private", "personal", "export", "exports", "import", "output", "input", "logs",
        "log", "cache", "config", "settings", "save", "saves", "install", "installers", "setup",
        "programs", "apps", "games", "tools", "utils", "users", "user", "home", "desktop",
    ];
    let l = q.trim().to_lowercase();
    // "New folder (2)", "Jauna mape 3"
    let base = l
        .trim_end_matches(|c: char| c.is_ascii_digit() || c == '(' || c == ')' || c == ' ' || c == '-' || c == '_')
        .trim();
    if base.is_empty() || l.chars().all(|c| c.is_ascii_digit() || !c.is_alphanumeric()) {
        return true;
    }
    GENERIC.contains(&base)
}

pub fn lookup(db: &crate::db::Db, names: &[String]) -> Vec<OnlineHit> {
    let mut out = Vec::new();
    let mut todo = Vec::new();
    for n in names {
        let q = clean_name(n);
        if q.chars().filter(|c| c.is_alphanumeric()).count() < 3 || is_generic_name(&q) {
            continue;
        }
        match db
            .get_setting(&format!("online:{}", norm(&q)))
            .and_then(|v| serde_json::from_str::<OnlineHit>(&v).ok())
        {
            Some(mut h) => {
                h.query = n.clone();
                out.push(h);
            }
            None if !todo.iter().any(|(_, t): &(String, String)| t == &q) => todo.push((n.clone(), q)),
            None => {}
        }
    }
    todo.truncate(40);
    let qs: Vec<String> = todo.iter().map(|(_, q)| q.clone()).collect();
    for raw in fetch_raw(&qs) {
        let hit = interpret(raw);
        if let Ok(json) = serde_json::to_string(&hit) {
            db.set_setting(&format!("online:{}", norm(&hit.query)), &json);
        }
        // Report back under every original name that mapped to this query.
        for (orig, q) in &todo {
            if q == &hit.query {
                let mut h = hit.clone();
                h.query = orig.clone();
                out.push(h);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn generic_names_are_not_looked_up() {
        assert!(super::is_generic_name("New folder"));
        assert!(super::is_generic_name("New folder (2)"));
        assert!(super::is_generic_name("Jauna mape"));
        assert!(super::is_generic_name("2024"));
        assert!(!super::is_generic_name("Ollama"));
        assert!(!super::is_generic_name("Hollow Knight"));
    }

    use super::*;

    #[test]
    fn cleans_release_names() {
        assert_eq!(clean_name("Hollow.Knight.v1.5.78-GOG"), "Hollow Knight");
        assert_eq!(clean_name("DarkSoulsIII"), "Dark Souls III");
        assert_eq!(clean_name("Factorio_x64"), "Factorio");
        assert_eq!(clean_name("Notepad++"), "Notepad++");
    }

    #[test]
    fn similarity() {
        assert!(similar("Hollow Knight", "Hollow Knight"));
        assert!(similar("Witcher 3", "The Witcher 3"));
        assert!(!similar("Foo", "Fallout 4"));
        assert!(shares_word("Metro Exodus", "Metro Exodus - Gold Edition"));
        assert!(!shares_word("BootstrapPackagedGame", "Among.the.Trolls"));
    }
}

