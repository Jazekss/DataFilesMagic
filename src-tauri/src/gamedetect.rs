//! Game-vs-program classification for installed apps and loose folders.
//!
//! The registry has no "this is a game" flag, so we combine cheap signals:
//! - the launcher that installed it (Steam/Epic/GOG/Ubisoft/EA/...),
//! - typical game install paths (`\steamapps\`, `\Games\`, ...),
//! - well-known game publishers,
//! - engine/runtime marker files in the install directory (Unity,
//!   Unreal, Godot, GameMaker, RPG Maker, Ren'Py, Steamworks, GOG Galaxy,
//!   Bink/FMOD/PhysX middleware ...).
//!
//! Each signal adds to a score; >= 50 means "game". Launchers themselves
//! (Steam, Epic Games Launcher, GOG Galaxy, Battle.net ...) are programs.

use crate::types::InstalledApp;
use std::path::Path;

/// Launcher / platform clients - always programs, never games.
const LAUNCHER_NAMES: &[&str] = &[
    "steam",
    "epic games launcher",
    "epic online services",
    "gog galaxy",
    "battle.net",
    "ubisoft connect",
    "uplay",
    "ea app",
    "origin",
    "riot client",
    "rockstar games launcher",
    "xbox",
    "amazon games",
    "itch",
    "playnite",
    "heroic",
    "geforce",
    "nvidia",
    "discord",
    "overwolf",
    "vortex",
    "mod organizer",
    "steamvr",
    "directx",
    "redistributable",
    "runtime",
    "anti-cheat",
    "anticheat",
    "easyanticheat",
    "battleye",
    "punkbuster",
    "launcher",
    "redist",
    "dedicated server",
    "sdk",
    "editor",
    "mod manager",
];

/// Publishers that (practically) only ship games.
const GAME_PUBLISHERS: &[&str] = &[
    "gog.com",
    "gog sp. z o.o.",
    "valve",
    "ubisoft",
    "electronic arts",
    "bethesda",
    "cd projekt",
    "rockstar games",
    "paradox interactive",
    "square enix",
    "bandai namco",
    "sega",
    "capcom",
    "2k",
    "thq nordic",
    "focus entertainment",
    "focus home",
    "devolver",
    "team17",
    "activision",
    "blizzard",
    "riot games",
    "warner bros. games",
    "deep silver",
    "koch media",
    "frontier developments",
    "re-logic",
    "mojang",
    "larian",
    "klei",
    "wargaming",
    "gaijin",
    "krafton",
    "hoyoverse",
    "mihoyo",
    "cognosphere",
    "nexon",
    "ncsoft",
    "kalypso",
    "505 games",
    "bohemia interactive",
    "codemasters",
    "remedy",
    "obsidian",
    "playway",
    "raw fury",
    "annapurna",
    "humble games",
    "tinybuild",
    "curve games",
    "nacon",
    "microids",
    "techland",
    "11 bit studios",
    "creative assembly",
    "firaxis",
    "io interactive",
    "fromsoftware",
    "konami",
    "koei tecmo",
    "embracer",
    "plaion",
    "big fish games",
    "alawar",
    "wildtangent",
    // Repack / pre-installed game distributors (Inno setups of games)
    "dixen18",
    "selezen",
    "fitgirl",
    "dodi",
    "elamigos",
    "xatab",
    "r.g. mechanics",
    "r.g. catalyst",
    "decepticon",
    "chovka",
    "kaos",
    "igruha",
    "freetp",
    "steamrip",
    "empress",
    "masquerade",
    "spieler",
];

/// Install-path fragments typical for games (lowercase, backslashes).
const GAME_PATH_HINTS: &[&str] = &[
    "\\steamapps\\common\\",
    "\\epic games\\",
    "\\gog games\\",
    "\\gog galaxy\\games\\",
    "\\ubisoft game launcher\\games\\",
    "\\ea games\\",
    "\\origin games\\",
    "\\xboxgames\\",
    "\\riot games\\",
    "\\rockstar games\\",
    "\\amazon games\\library\\",
    "\\itch\\apps\\",
    "\\games\\",
    "\\game\\",
    "\\spēles\\",
    "\\speles\\",
    "\\игры\\",
];

fn is_launcher_name(name_l: &str) -> bool {
    LAUNCHER_NAMES
        .iter()
        .any(|l| name_l == *l || name_l.starts_with(&format!("{} ", l)) || name_l.contains(l) && l.len() >= 8)
}

/// Score (0..100) of engine/runtime markers found in `dir` (top level
/// plus one level of sub-directories, no recursion beyond that).
pub fn dir_game_score(dir: &Path) -> u8 {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut score: u32 = 0;
    let mut chromium = false;
    // Archive files (.pak/.vpk/.pck) count once - Chromium apps ship dozens.
    let mut paks = false;
    let mut subdirs = Vec::new();
    for e in rd.flatten().take(500) {
        let n = e.file_name().to_string_lossy().to_lowercase();
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        // Chromium/Electron/CEF apps ship *.pak + ffmpeg/d3d files that
        // look like game data (Cursor, Opera GX, VS Code, Discord...).
        chromium |= is_chromium_file(&n) || (is_dir && is_version_dir(&n));
        if is_pak(&n) {
            if paks {
                continue;
            }
            paks = true;
        }
        score += name_score(&n, is_dir);
        if is_dir && subdirs.len() < 12 {
            subdirs.push(e.path());
        }
    }
    if score < 50 {
        // Binaries\Win64, bin\x64 etc. often hold the real markers.
        for s in subdirs {
            if let Ok(rd) = std::fs::read_dir(&s) {
                for e in rd.flatten().take(300) {
                    let n = e.file_name().to_string_lossy().to_lowercase();
                    let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
                    chromium |= is_chromium_file(&n);
                    if is_pak(&n) {
                        if paks {
                            continue;
                        }
                        paks = true;
                    }
                    score += name_score(&n, is_dir) / 2;
                }
            }
            if score >= 50 && !chromium {
                break;
            }
        }
    }
    if chromium {
        // Only hard engine evidence (Unity/Unreal/Steamworks) survives.
        score = score.saturating_sub(80);
    }
    score.min(100) as u8
}

fn is_pak(n: &str) -> bool {
    n.ends_with(".pak") || n.ends_with(".vpk") || n.ends_with(".pck")
}

/// "138.0.6044.65" - Chromium-style per-version install folder.
fn is_version_dir(n: &str) -> bool {
    let parts: Vec<&str> = n.split('.').collect();
    parts.len() >= 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

/// Chromium/Electron/CEF runtime files (browsers, VS Code-likes, Discord).
fn is_chromium_file(n: &str) -> bool {
    matches!(
        n,
        "icudtl.dat" | "chrome_elf.dll" | "libcef.dll" | "v8_context_snapshot.bin"
            | "snapshot_blob.bin" | "chrome_100_percent.pak" | "resources.pak"
            | "chrome.dll" | "msedge.dll" | "opera_browser.dll"
    )
}

fn name_score(n: &str, is_dir: bool) -> u32 {
    if is_dir {
        return match n {
            "engine" => 25,          // Unreal
            "renpy" | "game" => 15,  // Ren'Py / generic
            "www" => 5,              // RPG Maker MV/MZ
            "mods" | "saves" | "savegames" | "shadercache" => 15,
            _ if n.ends_with("_data") => 40, // Unity <Game>_Data
            _ => 0,
        };
    }
    match n {
        "unityplayer.dll" | "gameassembly.dll" => 60,
        "steam_api.dll" | "steam_api64.dll" | "steam_appid.txt" => 50,
        "galaxy.dll" | "galaxy64.dll" => 45,
        "eossdk-win64-shipping.dll" | "eossdk-win32-shipping.dll" => 45,
        "data.win" => 45, // GameMaker
        "nw.dll" | "rpg_core.js" => 20,
        "binkw32.dll" | "binkw64.dll" | "bink2w32.dll" | "bink2w64.dll" => 35,
        "fmod.dll" | "fmod64.dll" | "fmodex.dll" | "fmodex64.dll" | "fmodstudio.dll" => 30,
        "physxloader.dll" | "physx3_x64.dll" | "physx_64.dll" => 30,
        "xinput1_3.dll" | "d3dx9_43.dll" | "openal32.dll" => 15,
        "uplay_r1_loader64.dll" | "uplay_r1_loader.dll" | "upc_r2_loader64.dll" => 45,
        "easyanticheat" | "battleye" => 40,
        _ if n.starts_with("goggame-") && n.ends_with(".info") => 60,
        _ if n.ends_with(".pak") || n.ends_with(".vpk") || n.ends_with(".pck") => 25,
        _ if n.ends_with(".forge") || n.ends_with(".bdt") || n.ends_with(".rpa") => 30,
        _ if n.ends_with("-shipping.exe") => 50, // Unreal shipping build
        _ => 0,
    }
}

/// Path-only part of the game decision (no disk access).
pub fn path_looks_gameish(path: &str) -> bool {
    let l = format!("{}\\", path.to_lowercase().replace('/', "\\").trim_end_matches('\\'));
    if GAME_PATH_HINTS.iter().any(|h| l.contains(h)) {
        return true;
    }
    // Any folder segment like "SM-GAMES", "MyGames", "Games2" (but not
    // the profile's "Saved Games" or the launcher's own folders).
    l.split('\\').any(|seg| {
        seg.contains("games")
            && seg != "saved games"
            && seg != "my games"
            && seg != "epic games"
            && seg != "xboxgames"
    }) && !l.contains("\\epic games\\launcher")
}

/// Is this installed app a game? Reads a few directory entries of the
/// install location (cheap), never recurses deeply.
pub fn is_game(app: &InstalledApp) -> bool {
    if app.kind == "game" {
        return true;
    }
    if app.kind == "store" {
        // Store packages are opaque; only the name can tell.
        return false;
    }
    let name_l = app.name.to_lowercase();
    if is_launcher_name(&name_l) {
        return false;
    }
    let mut score: u32 = 0;
    if let Some(p) = app.publisher.as_deref() {
        let pl = p.to_lowercase();
        if GAME_PUBLISHERS.iter().any(|g| pl.contains(g)) {
            score += 50;
        }
    }
    if name_l.starts_with("steam app ") {
        score += 60;
    }
    if let Some(cmd) = app.uninstall_command.as_deref() {
        let c = cmd.to_lowercase();
        if c.starts_with("steam://") || c.contains("galaxyclient") || c.contains("uplay://") {
            score += 60;
        }
    }
    if let Some(loc) = app.install_location.as_deref() {
        if path_looks_gameish(loc) {
            score += 50;
        }
        if score < 50 && !loc.is_empty() {
            score += dir_game_score(Path::new(loc)) as u32;
        }
    }
    score >= 50
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, publisher: Option<&str>, loc: Option<&str>) -> InstalledApp {
        InstalledApp {
            name: name.into(),
            publisher: publisher.map(|s| s.into()),
            version: None,
            install_location: loc.map(|s| s.into()),
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "desktop".into(),
            note: None,
            is_game: false,
            is_new: false,
            first_seen_at: None,
        }
    }

    #[test]
    fn launchers_are_programs() {
        assert!(!is_game(&app("Steam", Some("Valve Corporation"), None)));
        assert!(!is_game(&app("GOG GALAXY", Some("GOG.com"), None)));
    }

    #[test]
    fn publisher_and_path_make_games() {
        assert!(is_game(&app("The Witcher 3", Some("GOG.com"), None)));
        assert!(is_game(&app("Foo", None, Some(r"D:\Games\Foo"))));
        assert!(is_game(&app("DREADMOOR", None, Some(r"X:\SM-GAMES\DREADMOOR"))));
        assert!(is_game(&app("Horizon Zero Dawn", Some("dixen18"), None)));
        assert!(!is_game(&app("7-Zip", Some("Igor Pavlov"), Some(r"C:\Program Files\7-Zip"))));
    }

    #[test]
    fn electron_is_not_a_game() {
        let d = tempfile::tempdir().unwrap();
        for f in ["resources.pak", "chrome_100_percent.pak", "icudtl.dat", "ffmpeg.dll"] {
            std::fs::write(d.path().join(f), b"x").unwrap();
        }
        assert!(dir_game_score(d.path()) < 50);
    }

    #[test]
    fn chromium_version_dirs_are_not_games() {
        let d = tempfile::tempdir().unwrap();
        let v = d.path().join("120.0.5543.160");
        std::fs::create_dir_all(&v).unwrap();
        for i in 0..10 {
            std::fs::write(v.join(format!("{}.pak", i)), b"x").unwrap();
        }
        std::fs::write(d.path().join("opera.exe"), b"x").unwrap();
        assert!(dir_game_score(d.path()) < 50);
    }

    #[test]
    fn unity_dir_scores() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("UnityPlayer.dll"), b"x").unwrap();
        assert!(dir_game_score(d.path()) >= 50);
    }
}
