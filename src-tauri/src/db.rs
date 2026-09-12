//! Local SQLite database. All writes stay inside the app-data directory.

use crate::types::{ColumnPref, FolderEntry};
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
CREATE TABLE IF NOT EXISTS settings_table_columns (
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
             FROM settings_table_columns WHERE table_id = ?1",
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
            "INSERT INTO settings_table_columns (table_id, column_id, width, visible, order_index, updated_at)
             VALUES (?1, ?2, ?3, COALESCE(?4, 1), COALESCE(?5, 0), datetime('now'))
             ON CONFLICT(table_id, column_id) DO UPDATE SET
                width = COALESCE(excluded.width, settings_table_columns.width),
                visible = COALESCE(?4, settings_table_columns.visible),
                order_index = COALESCE(?5, settings_table_columns.order_index),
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
            "DELETE FROM settings_table_columns WHERE table_id = ?1",
            params![table_id],
        );
    }

    pub fn reset_all_column_prefs(&self) {
        let conn = self.conn.lock();
        let _ = conn.execute("DELETE FROM settings_table_columns", []);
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

    pub fn set_user_label(&self, path: &str, label: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute(
            "INSERT INTO user_labels (path, label) VALUES (?1, ?2)
             ON CONFLICT(path, label) DO NOTHING",
            params![path, label],
        );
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
    fn ignored_paths_toggle() {
        let db = Db::open_in_memory().unwrap();
        db.set_ignored(r"C:\tmp\x", true);
        assert!(db.ignored_paths().contains(r"C:\tmp\x"));
        db.set_ignored(r"C:\tmp\x", false);
        assert!(!db.ignored_paths().contains(r"C:\tmp\x"));
    }
}
