use crate::db::Db;
use crate::types::{ScanProgress, ScanReport};
use parking_lot::Mutex;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

pub struct AppState {
    pub db: Arc<Db>,
    /// Set to true to request cancellation of the running scan.
    pub cancel: Arc<AtomicBool>,
    /// Latest progress snapshot (also emitted as a `scan-progress` event).
    pub status: Arc<Mutex<Option<ScanProgress>>>,
    /// Most recent finished report kept in memory for export/pages.
    pub last: Arc<Mutex<Option<ScanReport>>>,
}

impl AppState {
    pub fn new(db: Db) -> Self {
        Self {
            db: Arc::new(db),
            cancel: Arc::new(AtomicBool::new(false)),
            status: Arc::new(Mutex::new(None)),
            last: Arc::new(Mutex::new(None)),
        }
    }
}
