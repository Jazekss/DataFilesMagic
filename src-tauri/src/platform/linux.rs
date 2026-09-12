//! Linux dev stubs. Never present these as a real Windows scan.

/// On Linux there are no real Windows scan targets. Returns the demo
/// target list so the UI can be developed; results come from `mock`.
pub fn default_scan_targets() -> Vec<String> {
    super::mock::default_scan_targets()
}

pub fn appdata_roots() -> Vec<String> {
    Vec::new()
}
