use crate::platform;
use crate::types::DriveInfo;
use sysinfo::Disks;

/// Lists mounted drives. On non-Windows hosts returns mock Windows drives
/// so a Linux dev machine never shows Linux mounts as a "Windows scan".
///
/// On Windows this reads real volumes via sysinfo (GetLogicalDrives /
/// GetVolumeInformation equivalents) - the same numbers Explorer shows.
pub fn list_drives() -> Vec<DriveInfo> {
    if !platform::is_windows() {
        return platform::mock::mock_drives();
    }
    let disks = Disks::new_with_refreshed_list();
    let mut out: Vec<DriveInfo> = disks
        .iter()
        .map(|d| {
            let total = d.total_space();
            let free = d.available_space();
            let mount = d.mount_point().to_string_lossy().to_string();
            let label = d.name().to_string_lossy().to_string();
            DriveInfo {
                name: mount.trim_end_matches(['\\', '/']).to_string() + "\\",
                mount,
                label,
                file_system: d.file_system().to_string_lossy().to_string(),
                is_removable: d.is_removable(),
                total_bytes: total,
                used_bytes: total.saturating_sub(free),
                free_bytes: free,
            }
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// On a real Windows host this must return real drives - never the mock
    /// set (mock C:\ is 476 GB / 61 GB free, which no real machine should
    /// coincidentally match).
    #[cfg(windows)]
    #[test]
    fn windows_lists_real_drives() {
        let drives = list_drives();
        assert!(!drives.is_empty(), "expected at least one drive");
        assert!(drives.iter().any(|d| d.name == "C:\\"));
        for d in &drives {
            eprintln!(
                "drive {} ({}) {} total={} free={} fs={} removable={}",
                d.name,
                d.label,
                d.mount,
                d.total_bytes,
                d.free_bytes,
                d.file_system,
                d.is_removable
            );
            assert!(d.name.ends_with('\\'));
            assert!(d.total_bytes > 0);
            assert!(d.free_bytes <= d.total_bytes);
        }
        // Mock sentinel: the hard-coded demo C:\ is exactly 476 GB.
        let c = drives.iter().find(|d| d.name == "C:\\").unwrap();
        assert_ne!(
            c.total_bytes,
            476 * 1024 * 1024 * 1024,
            "got mock drive data on Windows"
        );
    }

    /// Mock data must never be served as a real scan on Windows.
    #[cfg(windows)]
    #[test]
    fn mock_not_used_on_windows_unless_forced() {
        assert!(!crate::platform::use_mock_data(false));
        assert!(crate::platform::use_mock_data(true));
    }
}
