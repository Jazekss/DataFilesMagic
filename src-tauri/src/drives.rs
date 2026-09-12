use crate::platform;
use crate::types::DriveInfo;
use sysinfo::Disks;

/// Lists mounted drives. On non-Windows hosts returns mock Windows drives
/// so a Linux dev machine never shows Linux mounts as a "Windows scan".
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
            DriveInfo {
                name: mount.trim_end_matches(['\\', '/']).to_string() + "\\",
                mount,
                file_system: d.file_system().to_string_lossy().to_string(),
                total_bytes: total,
                used_bytes: total.saturating_sub(free),
                free_bytes: free,
            }
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}
