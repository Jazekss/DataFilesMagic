use crate::types::ScanReport;

fn fmt_bytes(b: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let bf = b as f64;
    if bf >= GB {
        format!("{:.2} GB", bf / GB)
    } else if bf >= MB {
        format!("{:.2} MB", bf / MB)
    } else if bf >= KB {
        format!("{:.2} KB", bf / KB)
    } else {
        format!("{} B", b)
    }
}

/// Plain-text report. Contains only scan data - never secrets.
pub fn report_to_txt(report: &ScanReport) -> String {
    let mut s = String::new();
    s.push_str("Data&Files Magic - Scan Report\n");
    s.push_str("=============================\n");
    s.push_str("Analysis only - nothing is deleted automatically.\n\n");
    s.push_str(&format!("Scan id:      {}\n", report.scan_id));
    s.push_str(&format!("Started:      {}\n", report.started_at));
    s.push_str(&format!("Finished:     {}\n", report.finished_at));
    s.push_str(&format!("Cancelled:    {}\n", report.cancelled));
    s.push_str(&format!("Targets:      {}\n\n", report.targets.join(" ; ")));

    s.push_str("Folders (by size, desc)\n");
    s.push_str("-----------------------\n");
    for f in &report.folders {
        s.push_str(&format!(
            "{:>12}  {:<6}  {:>3}%  {:<16}  {}\n",
            fmt_bytes(f.size_bytes),
            f.risk.to_uppercase(),
            f.confidence,
            f.detected_type,
            f.path
        ));
    }
    s.push_str("\nLarge files\n-----------\n");
    for f in &report.files {
        s.push_str(&format!("{:>12}  {}\n", fmt_bytes(f.size_bytes), f.path));
    }
    if !report.denied_paths.is_empty() {
        s.push_str("\nAccess denied (skipped)\n-----------------------\n");
        for p in &report.denied_paths {
            s.push_str(&format!("{}\n", p));
        }
    }
    s
}

pub fn report_to_json(report: &ScanReport) -> String {
    serde_json::to_string_pretty(report).unwrap_or_else(|_| "{}".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{FileEntry, FolderEntry};

    fn sample() -> ScanReport {
        ScanReport {
            scan_id: "t1".into(),
            started_at: 1,
            finished_at: 2,
            cancelled: false,
            targets: vec![r"C:\Users\demo".into()],
            folders: vec![FolderEntry {
                path: r"C:\Users\demo\Cache".into(),
                name: "Cache".into(),
                parent_path: r"C:\Users\demo".into(),
                size_bytes: 2 * 1024 * 1024,
                file_count: 3,
                folder_count: 0,
                modified_at: 1,
                detected_type: "cache".into(),
                risk: "green".into(),
                owner_app: None,
                owner_vendor: None,
                owner_source: None,
                confidence: 85,
                is_ignored: false,
                note: None,
                exists: true,
                last_verified_at: 1,
                is_hidden: false,
                first_seen_at: None,
is_new: false,
                created_at: 0,
                is_link: false,
                is_container: false,
            }],
            files: vec![FileEntry {
                path: r"C:\a\b.bin".into(),
                name: "b.bin".into(),
                parent_path: r"C:\a".into(),
                size_bytes: 60 * 1024 * 1024,
                modified_at: 1,
                owner_app: None,
                detected_type: "file".into(),
                risk: "yellow".into(),
                exists: true,
                last_verified_at: 1,
                is_hidden: false,
            }],
            dirs_scanned: 1,
            files_seen: 3,
            denied_paths: vec![r"C:\denied".into()],
        }
    }

    #[test]
    fn txt_export_contains_key_data() {
        let txt = report_to_txt(&sample());
        assert!(txt.contains("Scan id:      t1"));
        assert!(txt.contains(r"C:\Users\demo\Cache"));
        assert!(txt.contains("GREEN"));
        assert!(txt.contains("b.bin"));
        assert!(txt.contains(r"C:\denied"));
    }

    #[test]
    fn json_export_parses() {
        let json = report_to_json(&sample());
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["scan_id"], "t1");
        assert_eq!(v["folders"][0]["risk"], "green");
        assert_eq!(v["files"][0]["name"], "b.bin");
    }
}
