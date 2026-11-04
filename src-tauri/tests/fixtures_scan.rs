//! Integration test: scans the committed test-fixtures tree.
//! Read-only - never writes outside the fixture directory.

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

use datafiles_magic_lib::scanner::run_scan;

fn fixture_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("test-fixtures")
        .join("mock-user")
}

#[test]
fn fixture_scan_finds_top_level_entries() {
    let root = fixture_root();
    if !root.exists() {
        eprintln!("fixture missing, skipping: {}", root.display());
        return;
    }
    let cancel = AtomicBool::new(false);
    let pause = AtomicBool::new(false);
    let report = run_scan(
        &[root.to_string_lossy().to_string()],
        &std::collections::HashMap::new(),
        &std::collections::HashMap::new(),
        &[],
        &cancel,
        &pause,
        |_| {},
    );
    assert!(!report.cancelled);
    let names: Vec<&str> = report.folders.iter().map(|f| f.name.as_str()).collect();
    assert!(names.contains(&"AppData"));
    assert!(names.contains(&"Downloads"));
    assert!(names.contains(&"Documents"));
}

#[test]
fn fixture_scan_appdata_local() {
    let root = fixture_root().join("AppData").join("Local");
    if !root.exists() {
        return;
    }
    let cancel = AtomicBool::new(false);
    let pause = AtomicBool::new(false);
    let report = run_scan(
        &[root.to_string_lossy().to_string()],
        &std::collections::HashMap::new(),
        &std::collections::HashMap::new(),
        &[],
        &cancel,
        &pause,
        |_| {},
    );
    let discord = report
        .folders
        .iter()
        .find(|f| f.name == "Discord")
        .expect("Discord folder");
    // Owner detected from the well-known folder name.
    assert_eq!(discord.owner_app.as_deref(), Some("Discord"));
    assert!(discord.size_bytes > 0);
}
