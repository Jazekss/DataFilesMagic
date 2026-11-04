use crate::db::Db;
use crate::types::{ScanProgress, ScanReport};
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

pub struct AppState {
    pub db: Arc<Db>,
    /// Directory holding the app's own data (DB, langs/). Preferably next
    /// to the executable so data does not clutter AppData; falls back to
    /// the OS app-data dir when the install dir is not writable.
    pub data_dir: PathBuf,
    /// Set to true to request cancellation of the running scan.
    pub cancel: Arc<AtomicBool>,
    /// Set to true to pause the running scan (it waits until cleared).
    pub pause: Arc<AtomicBool>,
    /// Latest progress snapshot (also emitted as a `scan-progress` event).
    pub status: Arc<Mutex<Option<ScanProgress>>>,
    /// Most recent finished report kept in memory for export/pages.
    pub last: Arc<Mutex<Option<ScanReport>>>,
}

impl AppState {
    pub fn new(db: Db, data_dir: PathBuf) -> Self {
        Self {
            db: Arc::new(db),
            data_dir,
            cancel: Arc::new(AtomicBool::new(false)),
            pause: Arc::new(AtomicBool::new(false)),
            status: Arc::new(Mutex::new(None)),
            last: Arc::new(Mutex::new(None)),
        }
    }
}
