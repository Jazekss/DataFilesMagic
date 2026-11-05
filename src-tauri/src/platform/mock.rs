//! Mock/demo data for UI development, tests and screenshots.
//! Used automatically on non-Windows platforms so Linux paths are never
//! shown as a real Windows scan result.

use crate::types::{DriveInfo, FileEntry, FolderEntry, InstalledApp, ScanReport, ScanTarget};

/// Mock mirror of `windows::scan_targets`: C:\ granular + D:\ and X:\
/// whole-drive roots.
pub fn scan_targets() -> Vec<ScanTarget> {
    let mut out = Vec::new();
    let mut tgt = |path: &str, drive: &str, kind: &str| {
        out.push(ScanTarget {
            path: path.to_string(),
            drive: drive.to_string(),
            kind: kind.to_string(),
        });
    };
    tgt(r"C:\", r"C:\", "drive");
    for p in [
        r"C:\Users\demo",
        r"C:\Users\demo\AppData\Local",
        r"C:\Users\demo\AppData\Roaming",
        r"C:\Users\demo\AppData\LocalLow",
        r"C:\Users\demo\Documents",
        r"C:\Users\demo\Downloads",
        r"C:\Users\demo\Saved Games",
    ] {
        tgt(p, r"C:\", "user");
    }
    for p in [r"C:\ProgramData", r"C:\Program Files", r"C:\Program Files (x86)"] {
        tgt(p, r"C:\", "system");
    }
    for d in mock_drives() {
        if !d.mount.eq_ignore_ascii_case(r"C:\") {
            tgt(&d.mount, &d.mount, "drive");
        }
    }
    out
}

pub fn default_scan_targets() -> Vec<String> {
    vec![
        r"C:\".to_string(),
        r"C:\Users\demo".to_string(),
        r"C:\Users\demo\AppData\Local".to_string(),
        r"C:\Users\demo\AppData\Roaming".to_string(),
        r"C:\Users\demo\AppData\LocalLow".to_string(),
        r"C:\Users\demo\Documents".to_string(),
        r"C:\Users\demo\Downloads".to_string(),
        r"C:\Users\demo\Saved Games".to_string(),
        r"C:\ProgramData".to_string(),
        r"C:\Program Files".to_string(),
        r"C:\Program Files (x86)".to_string(),
    ]
}

pub fn appdata_roots() -> Vec<String> {
    vec![
        r"C:\Users\demo\AppData\Local".to_string(),
        r"C:\Users\demo\AppData\Roaming".to_string(),
        r"C:\Users\demo\AppData\LocalLow".to_string(),
    ]
}

pub fn mock_drives() -> Vec<DriveInfo> {
    vec![
        DriveInfo {
            name: "C:\\".into(),
            mount: "C:\\".into(),
            label: "System".into(),
            file_system: "NTFS".into(),
            is_removable: false,
            total_bytes: 476 * GB,
            used_bytes: 415 * GB,
            free_bytes: 61 * GB,
        },
        DriveInfo {
            name: "D:\\".into(),
            mount: "D:\\".into(),
            label: "Data".into(),
            file_system: "NTFS".into(),
            is_removable: false,
            total_bytes: 1965 * GB,
            used_bytes: 1170 * GB,
            free_bytes: 795 * GB,
        },
        DriveInfo {
            name: "X:\\".into(),
            mount: "X:\\".into(),
            label: "Projects".into(),
            file_system: "NTFS".into(),
            is_removable: false,
            total_bytes: 931 * GB,
            used_bytes: 843 * GB,
            free_bytes: 88 * GB,
        },
    ]
}

const GB: u64 = 1024 * 1024 * 1024;
const MB: u64 = 1024 * 1024;

#[allow(clippy::too_many_arguments)]
fn folder(
    name: &str,
    path: &str,
    size_mb: u64,
    files: u64,
    folders: u64,
    dtype: &str,
    risk: &str,
    owner: Option<&str>,
    conf: u8,
) -> FolderEntry {
    let parent = std::path::Path::new(path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    FolderEntry {
        path: path.to_string(),
        name: name.to_string(),
        parent_path: parent,
        size_bytes: size_mb * MB,
        file_count: files,
        folder_count: folders,
        modified_at: 1_756_000_000,
        detected_type: dtype.to_string(),
        risk: risk.to_string(),
        owner_app: owner.map(|s| s.to_string()),
        owner_vendor: None,
        owner_source: owner.map(|_| "rules".to_string()),
        confidence: conf,
        is_ignored: false,
        note: None,
        exists: true,
        last_verified_at: 1_756_000_000,
        is_hidden: false,
        first_seen_at: None,
is_new: false,
            created_at: 0,
            is_link: false,
        is_container: false,
    }
}

pub fn mock_report() -> ScanReport {
    let folders = vec![
        folder(
            "Downloads",
            r"C:\Users\demo\Downloads",
            24 * 1024,
            812,
            34,
            "downloads",
            "yellow",
            None,
            85,
        ),
        folder(
            "WinSxS",
            r"C:\Windows\WinSxS",
            9 * 1024 + 110,
            0,
            0,
            "protected_system",
            "red",
            None,
            100,
        ),
        folder(
            "zz_tmp_build",
            r"X:\Apps\zz_tmp_build",
            5 * 1024 + 700,
            3201,
            140,
            "unknown",
            "yellow",
            None,
            20,
        ),
        folder(
            "GPUCache",
            r"C:\Users\demo\AppData\Local\Discord\GPUCache",
            3400,
            1204,
            8,
            "gpu_cache",
            "green",
            Some("Discord"),
            85,
        ),
        folder(
            "webcache",
            r"C:\Users\demo\AppData\Local\Epic Games\EpicGamesLauncher\Saved\webcache",
            1800,
            712,
            12,
            "launcher_cache",
            "green",
            Some("Epic Games Launcher"),
            90,
        ),
        folder(
            "SaveGames",
            r"C:\Users\demo\AppData\Local\Starfell\Saved\SaveGames",
            614,
            96,
            2,
            "unreal_saves",
            "yellow",
            Some("Starfell"),
            90,
        ),
        folder(
            "lakeside-1489231",
            r"C:\Users\demo\AppData\Roaming\RenPy\lakeside-1489231",
            204,
            48,
            1,
            "renpy_saves",
            "yellow",
            Some("lakeside"),
            90,
        ),
        folder(
            "htmlcache",
            r"C:\Program Files (x86)\Steam\htmlcache",
            388,
            210,
            4,
            "launcher_cache",
            "green",
            Some("Steam"),
            88,
        ),
        folder(
            "Logs",
            r"C:\Users\demo\AppData\Local\Starfell\Saved\Logs",
            30,
            1,
            0,
            "unreal_logs",
            "green",
            Some("Starfell"),
            90,
        ),
        folder(
            "Example Game",
            r"C:\Users\demo\AppData\LocalLow\Example Studio\Example Game",
            512,
            330,
            9,
            "unity_game_data",
            "yellow",
            Some("Example Studio / Example Game"),
            75,
        ),
        folder(
            "Crashpad",
            r"C:\Users\demo\AppData\Roaming\Code\Crashpad",
            12,
            14,
            0,
            "crash_dumps",
            "green",
            Some("VS Code"),
            90,
        ),
        folder(
            "WindowsApps",
            r"C:\Program Files\WindowsApps",
            22 * 1024,
            0,
            0,
            "protected_system",
            "red",
            None,
            100,
        ),
    ];
    let files = vec![
        FileEntry {
            path: r"D:\ISO\windows11-23h2.iso".into(),
            name: "windows11-23h2.iso".into(),
            parent_path: r"D:\ISO".into(),
            size_bytes: 6500 * MB,
            modified_at: 1_756_000_000,
            owner_app: None,
            detected_type: "file".into(),
            risk: "yellow".into(),
            exists: true,
            last_verified_at: 1_756_000_000,
            is_hidden: false,
        },
        FileEntry {
            path: r"C:\Users\demo\Downloads\gamepack.7z".into(),
            name: "gamepack.7z".into(),
            parent_path: r"C:\Users\demo\Downloads".into(),
            size_bytes: 4100 * MB,
            modified_at: 1_756_000_000,
            owner_app: None,
            detected_type: "file".into(),
            risk: "yellow".into(),
            exists: true,
            last_verified_at: 1_756_000_000,
            is_hidden: false,
        },
        FileEntry {
            path: r"C:\Users\demo\Videos\capture-2026-08-02.mkv".into(),
            name: "capture-2026-08-02.mkv".into(),
            parent_path: r"C:\Users\demo\Videos".into(),
            size_bytes: 3200 * MB,
            modified_at: 1_756_000_000,
            owner_app: None,
            detected_type: "file".into(),
            risk: "yellow".into(),
            exists: true,
            last_verified_at: 1_756_000_000,
            is_hidden: false,
        },
    ];
    ScanReport {
        scan_id: "mock-scan".into(),
        started_at: 1_756_000_000,
        finished_at: 1_756_000_060,
        cancelled: false,
        targets: default_scan_targets(),
        dirs_scanned: folders.len() as u64,
        folders,
        files,
        files_seen: 1_900,
        denied_paths: vec![r"C:\System Volume Information".into()],
    }
}

pub fn mock_installed_apps() -> Vec<InstalledApp> {
    vec![
        InstalledApp {
            name: "Discord".into(),
            publisher: Some("Discord Inc.".into()),
            version: Some("1.0.9190".into()),
            install_location: Some(r"C:\Users\demo\AppData\Local\Discord".into()),
            uninstall_command: Some(r"C:\Users\demo\AppData\Local\Discord\Update.exe --uninstall".into()),
            estimated_size_bytes: Some(512 * MB),
            registry_key: Some(r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Discord".into()),
            install_date: Some("20260110".into()),
            kind: "desktop".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        },
        InstalledApp {
            name: "Steam".into(),
            publisher: Some("Valve Corporation".into()),
            version: None,
            install_location: Some(r"C:\Program Files (x86)\Steam".into()),
            uninstall_command: Some(r"C:\Program Files (x86)\Steam\uninstall.exe".into()),
            estimated_size_bytes: Some(900 * MB),
            registry_key: Some(r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam".into()),
            install_date: Some("20251102".into()),
            kind: "desktop".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        },
        InstalledApp {
            name: "Visual Studio Code".into(),
            publisher: Some("Microsoft Corporation".into()),
            version: Some("1.103.0".into()),
            install_location: Some(r"C:\Users\demo\AppData\Local\Programs\Microsoft VS Code".into()),
            uninstall_command: None,
            estimated_size_bytes: Some(380 * MB),
            registry_key: Some(r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{771FD6B0-FA20-440A-A002-3B3BAC16DC50}_is1".into()),
            install_date: Some("20260420".into()),
            kind: "desktop".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        },
    ]
}

pub fn mock_store_apps() -> Vec<InstalledApp> {
    vec![
        InstalledApp {
            name: "Microsoft.WindowsCalculator".into(),
            publisher: Some("CN=Microsoft Corporation".into()),
            version: Some("11.2501.2.0".into()),
            install_location: Some(r"C:\Program Files\WindowsApps\Microsoft.WindowsCalculator_11.2501.2.0_x64__8wekyb3d8bbwe".into()),
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "store".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        },
        InstalledApp {
            name: "Microsoft.XboxGamingOverlay".into(),
            publisher: Some("CN=Microsoft Corporation".into()),
            version: Some("7.225.4192.0".into()),
            install_location: Some(r"C:\Program Files\WindowsApps\Microsoft.XboxGamingOverlay_7.225.4192.0_x64__8wekyb3d8bbwe".into()),
            uninstall_command: None,
            estimated_size_bytes: None,
            registry_key: None,
            install_date: None,
            kind: "store".into(),
            note: None,
is_game: false, is_new: false, first_seen_at: None,
        },
    ]
}
