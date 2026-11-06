//! Local SQLite database. All writes stay inside the app-data directory.

use crate::types::{ColumnPref, FolderEntry, ScanReport};
use parking_lot::Mutex;
use rusqlite::{params, Connection};
use std::collections::HashSet;
use std::path::Path;

pub struct Db {
    conn: Mutex<Connection>,
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS scan_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'custom',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS scan_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id TEXT NOT NULL,
    path TEXT NOT NULL,
    name TEXT,
    parent_path TEXT,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    file_count INTEGER NOT NULL DEFAULT 0,
    folder_count INTEGER NOT NULL DEFAULT 0,
    modified_at INTEGER,
    scanned_at INTEGER,
    detected_type TEXT,
    risk_level TEXT,
    owner_app_id INTEGER,
    owner_app TEXT,
    confidence INTEGER NOT NULL DEFAULT 0,
    is_ignored INTEGER NOT NULL DEFAULT 0,
    notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_scan_results_scan ON scan_results(scan_id);
CREATE TABLE IF NOT EXISTS known_apps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    publisher TEXT,
    kind TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS known_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    owner_app_id INTEGER,
    label TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ignored_paths (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cleanup_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern TEXT NOT NULL,
    detected_type TEXT,
    risk_level TEXT NOT NULL DEFAULT 'green',
    description TEXT,
    allowed_action TEXT NOT NULL DEFAULT 'report'
);
CREATE TABLE IF NOT EXISTS risk_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern TEXT NOT NULL,
    risk_level TEXT NOT NULL,
    description TEXT
);
CREATE TABLE IF NOT EXISTS user_labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(path, label)
);
CREATE TABLE IF NOT EXISTS backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_path TEXT,
    backup_path TEXT,
    status TEXT NOT NULL DEFAULT 'recorded',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS app_registry_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    publisher TEXT,
    version TEXT,
    install_location TEXT,
    uninstall_command TEXT,
    estimated_size_bytes INTEGER,
    registry_key TEXT,
    install_date TEXT,
    kind TEXT NOT NULL DEFAULT 'desktop',
    scanned_at INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS scan_reports (
    scan_id TEXT PRIMARY KEY,
    finished_at INTEGER NOT NULL DEFAULT 0,
    cancelled INTEGER NOT NULL DEFAULT 0,
    targets_json TEXT,
    folders_json TEXT,
    files_json TEXT,
    denied_json TEXT,
    dirs_scanned INTEGER NOT NULL DEFAULT 0,
    files_seen INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS lookup_results (
    query TEXT PRIMARY KEY,
    detected_name TEXT,
    detected_type TEXT,
    publisher TEXT,
    confidence INTEGER NOT NULL DEFAULT 0,
    source TEXT,
    checked_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_overrides (
    path TEXT PRIMARY KEY,
    owner_name TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS moved_items (
    original TEXT PRIMARY KEY,
    target TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    file_count INTEGER NOT NULL DEFAULT 0,
    moved_at INTEGER NOT NULL DEFAULT 0,
    owner TEXT NOT NULL DEFAULT '',
    leftover TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS seen_paths (
    path TEXT PRIMARY KEY,
    first_seen_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS seen_apps (
    key TEXT PRIMARY KEY,
    first_seen_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS table_layouts (
    table_id TEXT NOT NULL,
    column_id TEXT NOT NULL,
    width INTEGER,
    visible INTEGER NOT NULL DEFAULT 1,
    order_index INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (table_id, column_id)
);
"#;

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// In-memory database for tests.
    pub fn open_in_memory() -> rusqlite::Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Records a folder moved to another drive (junction left behind).
    #[allow(clippy::too_many_arguments)]
    pub fn add_moved(
        &self,
        original: &str,
        target: &str,
        size_bytes: u64,
        file_count: u64,
        moved_at: i64,
        owner: &str,
        leftover: &str,
    ) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT OR REPLACE INTO moved_items
             (original, target, size_bytes, file_count, moved_at, owner, leftover)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                original,
                target,
                size_bytes as i64,
                file_count as i64,
                moved_at,
                owner,
                leftover
            ],
        );
    }

    pub fn remove_moved(&self, original: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "DELETE FROM moved_items WHERE lower(original) = lower(?1)",
            params![original],
        );
    }

    /// (original, target, size, files, moved_at, owner, leftover)
    #[allow(clippy::type_complexity)]
    pub fn list_moved(&self) -> Vec<(String, String, u64, u64, i64, String, String)> {
        let conn = self.conn.lock();
        let mut stmt = match conn.prepare(
            "SELECT original, target, size_bytes, file_count, moved_at, owner, leftover
             FROM moved_items ORDER BY moved_at DESC",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)? as u64,
                r.get::<_, i64>(3)? as u64,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, String>(6)?,
            ))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    pub fn get_setting(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .ok()
    }

    pub fn set_setting(&self, key: &str, value: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            params![key, value],
        );
    }

    pub fn column_prefs(&self, table_id: &str) -> Vec<ColumnPref> {
        let conn = self.conn.lock();
        let mut stmt = match conn.prepare(
            "SELECT table_id, column_id, width, visible, order_index
             FROM table_layouts WHERE table_id = ?1",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(params![table_id], |r| {
            Ok(ColumnPref {
                table_id: r.get(0)?,
                column_id: r.get(1)?,
                width: r.get(2)?,
                visible: r.get::<_, i64>(3)? != 0,
                order_index: r.get(4)?,
            })
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    pub fn set_column_pref(
        &self,
        table_id: &str,
        column_id: &str,
        width: Option<i64>,
        visible: Option<bool>,
        order_index: Option<i64>,
    ) {
        let conn = self.conn.lock();
        // Upsert preserving fields not provided.
        let _ = conn.execute(
            "INSERT INTO table_layouts (table_id, column_id, width, visible, order_index, updated_at)
             VALUES (?1, ?2, ?3, COALESCE(?4, 1), COALESCE(?5, 0), datetime('now'))
             ON CONFLICT(table_id, column_id) DO UPDATE SET
                width = COALESCE(excluded.width, table_layouts.width),
                visible = COALESCE(?4, table_layouts.visible),
                order_index = COALESCE(?5, table_layouts.order_index),
                updated_at = datetime('now')",
            params![
                table_id,
                column_id,
                width,
                visible.map(|v| v as i64),
                order_index
            ],
        );
    }

    pub fn reset_column_prefs(&self, table_id: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "DELETE FROM table_layouts WHERE table_id = ?1",
            params![table_id],
        );
    }

    pub fn reset_all_column_prefs(&self) {
        let conn = self.conn.lock();
        let _ = conn.execute("DELETE FROM table_layouts", []);
    }

    pub fn set_ignored(&self, path: &str, ignored: bool) {
        let conn = self.conn.lock();
        if ignored {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO ignored_paths (path) VALUES (?1)",
                params![path],
            );
        } else {
            let _ = conn.execute("DELETE FROM ignored_paths WHERE path = ?1", params![path]);
        }
    }

    pub fn ignored_paths(&self) -> HashSet<String> {
        let conn = self.conn.lock();
        let mut stmt = match conn.prepare("SELECT path FROM ignored_paths") {
            Ok(s) => s,
            Err(_) => return HashSet::new(),
        };
        stmt.query_map([], |r| r.get::<_, String>(0))
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default()
    }

    /// Persists a complete scan report so results survive reload/restart.
    /// Old reports are kept (history); lookups always read the newest.
    pub fn save_report(&self, report: &ScanReport) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT OR REPLACE INTO scan_reports
             (scan_id, finished_at, cancelled, targets_json, folders_json,
              files_json, denied_json, dirs_scanned, files_seen)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![
                report.scan_id,
                report.finished_at,
                report.cancelled as i64,
                serde_json::to_string(&report.targets).unwrap_or_default(),
                serde_json::to_string(&report.folders).unwrap_or_default(),
                serde_json::to_string(&report.files).unwrap_or_default(),
                serde_json::to_string(&report.denied_paths).unwrap_or_default(),
                report.dirs_scanned as i64,
                report.files_seen as i64,
            ],
        );
        // Keep the last 10 reports only.
        let _ = conn.execute(
            "DELETE FROM scan_reports WHERE scan_id NOT IN
             (SELECT scan_id FROM scan_reports ORDER BY finished_at DESC LIMIT 10)",
            [],
        );
    }

    /// The newest finished report before `scan_id`: (finished_at, targets,
    /// folders). Used to show what changed since the previous scan.
    pub fn load_previous_report(
        &self,
        scan_id: &str,
    ) -> Option<(i64, Vec<String>, Vec<crate::types::FolderEntry>)> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                "SELECT finished_at, targets_json, folders_json FROM scan_reports
                 WHERE scan_id <> ?1 AND cancelled = 0
                   AND finished_at <= (SELECT COALESCE(MAX(finished_at), 0)
                                       FROM scan_reports WHERE scan_id = ?1)
                 ORDER BY finished_at DESC LIMIT 1",
                params![scan_id],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .ok()?;
        let targets = serde_json::from_str(&row.1).unwrap_or_default();
        let folders = serde_json::from_str(&row.2).unwrap_or_default();
        Some((row.0, targets, folders))
    }

    /// Most recent persisted report, or None when the database has none.
    pub fn load_last_report(&self) -> Option<ScanReport> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                "SELECT scan_id, finished_at, cancelled, targets_json,
                        folders_json, files_json, denied_json,
                        dirs_scanned, files_seen
                 FROM scan_reports ORDER BY finished_at DESC LIMIT 1",
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)? != 0,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, i64>(7)? as u64,
                        r.get::<_, i64>(8)? as u64,
                    ))
                },
            )
            .ok()?;
        let (scan_id, finished_at, cancelled, targets, folders, files, denied, dirs, fseen) = row;
        let mut report = ScanReport {
            scan_id,
            started_at: finished_at,
            finished_at,
            cancelled,
            targets: serde_json::from_str(&targets).unwrap_or_default(),
            folders: serde_json::from_str(&folders).unwrap_or_default(),
            files: serde_json::from_str(&files).unwrap_or_default(),
            dirs_scanned: dirs,
            files_seen: fseen,
            denied_paths: serde_json::from_str(&denied).unwrap_or_default(),
        };
        report.folders.retain(|f| !f.path.is_empty());
        Some(report)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn save_lookup(
        &self,
        query: &str,
        name: &str,
        dtype: &str,
        publisher: &str,
        confidence: u8,
        source: &str,
        checked_at: i64,
    ) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT OR REPLACE INTO lookup_results
             (query, detected_name, detected_type, publisher, confidence, source, checked_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                query,
                name,
                dtype,
                publisher,
                confidence as i64,
                source,
                checked_at
            ],
        );
    }

    pub fn get_lookup(&self, query: &str) -> Option<(String, String, u8)> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT detected_name, detected_type, confidence
             FROM lookup_results WHERE query = ?1",
            params![query],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)? as u8,
                ))
            },
        )
        .ok()
    }

    pub fn set_user_label(&self, path: &str, label: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT INTO user_labels (path, label) VALUES (?1, ?2)
             ON CONFLICT(path, label) DO NOTHING",
            params![path, label],
        );
    }

    /// Manual owner/category/note for a path - highest-priority signal
    /// in ownership detection.
    pub fn set_user_override(&self, path: &str, owner: &str, category: &str, note: &str) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT INTO user_overrides (path, owner_name, category, note, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)
             ON CONFLICT(path) DO UPDATE SET owner_name = excluded.owner_name,
               category = excluded.category, note = excluded.note,
               updated_at = excluded.updated_at",
            params![path, owner, category, note, now],
        );
    }

    pub fn remove_user_override(&self, path: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute("DELETE FROM user_overrides WHERE path = ?1", params![path]);
    }

    /// map: lowercase path -> (owner_name, category, note)
    pub fn user_overrides(&self) -> std::collections::HashMap<String, (String, String, String)> {
        let conn = self.conn.lock();
        let mut stmt = conn
            .prepare("SELECT path, owner_name, category, note FROM user_overrides")
            .unwrap();
        stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?.to_lowercase(),
                (
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ),
            ))
        })
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .collect()
    }

    /// Records scanned folder paths and returns `lowercase path ->
    /// first_seen_at`. Paths under a target that had nothing recorded yet
    /// form a baseline (first_seen_at = 0, i.e. "not new"), so the very
    /// first scan of an area never lights everything up as new.
    pub fn record_seen_paths(
        &self,
        targets: &[String],
        paths: &[String],
        now: i64,
    ) -> std::collections::HashMap<String, i64> {
        let mut conn = self.conn.lock();
        let mut out = std::collections::HashMap::new();
        let Ok(tx) = conn.transaction() else {
            return out;
        };
        let norm = |p: &str| p.trim_end_matches(['\\', '/']).to_lowercase();
        let tnorm: Vec<String> = targets.iter().map(|t| norm(t)).collect();
        let fresh: Vec<bool> = tnorm
            .iter()
            .map(|t| {
                tx.query_row(
                    "SELECT 1 FROM seen_paths WHERE path = ?1 OR substr(path, 1, ?2) = ?3 LIMIT 1",
                    params![t, (t.len() + 1) as i64, format!("{}\\", t)],
                    |_| Ok(()),
                )
                .is_err()
            })
            .collect();
        for p in paths {
            let k = norm(p);
            let baseline = tnorm
                .iter()
                .zip(&fresh)
                .filter(|(t, _)| k == **t || k.starts_with(&format!("{}\\", t)))
                .max_by_key(|(t, _)| t.len())
                .map(|(_, f)| *f)
                .unwrap_or(false);
            let ts = if baseline { 0 } else { now };
            let _ = tx.execute(
                "INSERT OR IGNORE INTO seen_paths (path, first_seen_at) VALUES (?1, ?2)",
                params![k, ts],
            );
            let fs: i64 = tx
                .query_row(
                    "SELECT first_seen_at FROM seen_paths WHERE path = ?1",
                    params![k],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            out.insert(k, fs);
        }
        let _ = tx.commit();
        out
    }

    /// Records installed-app keys (lowercase names). The first call ever
    /// records a baseline (0); later new keys get `now`.
    pub fn record_seen_apps(&self, keys: &[String], now: i64) {
        let mut conn = self.conn.lock();
        let empty: bool = conn
            .query_row("SELECT COUNT(*) FROM seen_apps", [], |r| r.get::<_, i64>(0))
            .map(|n| n == 0)
            .unwrap_or(true);
        let ts = if empty { 0 } else { now };
        if let Ok(tx) = conn.transaction() {
            for k in keys {
                let _ = tx.execute(
                    "INSERT OR IGNORE INTO seen_apps (key, first_seen_at) VALUES (?1, ?2)",
                    params![k, ts],
                );
            }
            let _ = tx.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('appsSeenAt', ?1)",
                params![now.to_string()],
            );
            let _ = tx.commit();
        };
    }

    pub fn seen_apps(&self) -> std::collections::HashMap<String, i64> {
        let conn = self.conn.lock();
        let Ok(mut st) = conn.prepare("SELECT key, first_seen_at FROM seen_apps") else {
            return Default::default();
        };
        st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default()
    }

    pub fn insert_scan_results(&self, scan_id: &str, scanned_at: i64, entries: &[FolderEntry]) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "DELETE FROM scan_results WHERE scan_id = ?1",
            params![scan_id],
        );
        for e in entries {
            let _ = conn.execute(
                "INSERT INTO scan_results
                 (scan_id, path, name, parent_path, size_bytes, file_count, folder_count,
                  modified_at, scanned_at, detected_type, risk_level, owner_app, confidence,
                  is_ignored, notes)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
                params![
                    scan_id,
                    e.path,
                    e.name,
                    e.parent_path,
                    e.size_bytes as i64,
                    e.file_count as i64,
                    e.folder_count as i64,
                    e.modified_at,
                    scanned_at,
                    e.detected_type,
                    e.risk,
                    e.owner_app,
                    e.confidence as i64,
                    e.is_ignored as i64,
                    e.note,
                ],
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        assert!(db.get_setting("theme").is_none());
        db.set_setting("theme", "dark");
        assert_eq!(db.get_setting("theme").as_deref(), Some("dark"));
        db.set_setting("theme", "light");
        assert_eq!(db.get_setting("theme").as_deref(), Some("light"));
    }

    #[test]
    fn column_prefs_persist() {
        let db = Db::open_in_memory().unwrap();
        db.set_column_pref("tbl", "name", Some(240), Some(true), Some(0));
        db.set_column_pref("tbl", "path", Some(400), Some(false), Some(1));
        let prefs = db.column_prefs("tbl");
        assert_eq!(prefs.len(), 2);
        let path = prefs.iter().find(|p| p.column_id == "path").unwrap();
        assert_eq!(path.width, Some(400));
        assert!(!path.visible);
        // Partial update keeps stored width.
        db.set_column_pref("tbl", "path", None, Some(true), None);
        let path = db
            .column_prefs("tbl")
            .into_iter()
            .find(|p| p.column_id == "path")
            .unwrap();
        assert_eq!(path.width, Some(400));
        assert!(path.visible);
        db.reset_column_prefs("tbl");
        assert!(db.column_prefs("tbl").is_empty());
    }

    #[test]
    fn report_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        let report = ScanReport {
            scan_id: "s1".into(),
            started_at: 1,
            finished_at: 2,
            cancelled: false,
            targets: vec![r"C:\x".into()],
            folders: vec![FolderEntry {
                path: r"C:\x\y".into(),
                name: "y".into(),
                parent_path: r"C:\x".into(),
                size_bytes: 42,
                file_count: 1,
                folder_count: 0,
                modified_at: 9,
                detected_type: "app_data".into(),
                risk: "yellow".into(),
                owner_app: Some("App".into()),
                owner_vendor: None,
                owner_source: Some("registry_name".into()),
                confidence: 85,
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
            files: Vec::new(),
            dirs_scanned: 5,
            files_seen: 100,
            denied_paths: Vec::new(),
        };
        db.save_report(&report);
        let loaded = db.load_last_report().unwrap();
        assert_eq!(loaded.scan_id, "s1");
        assert_eq!(loaded.folders.len(), 1);
        assert_eq!(loaded.folders[0].owner_app.as_deref(), Some("App"));
        assert_eq!(
            loaded.folders[0].owner_source.as_deref(),
            Some("registry_name")
        );
        assert_eq!(loaded.files_seen, 100);
    }

    #[test]
    fn ignored_paths_toggle() {
        let db = Db::open_in_memory().unwrap();
        db.set_ignored(r"C:\tmp\x", true);
        assert!(db.ignored_paths().contains(r"C:\tmp\x"));
        db.set_ignored(r"C:\tmp\x", false);
        assert!(!db.ignored_paths().contains(r"C:\tmp\x"));
    }
}
