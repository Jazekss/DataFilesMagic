//! Re-linking after a Windows reinstall.
//!
//! Every move writes/refreshes `DataFilesMagic-links.json` in the move
//! target root (e.g. `D:\DFM\DataFilesMagic-links.json`). The moved data
//! itself stays on that drive, so after a clean Windows install DFM can
//! read the manifest and re-create the junctions at the original paths -
//! programs/games then find their data again without copying anything.
//!
//! Paths inside the primary user's profile are stored relative to the
//! profile, so a different user name on the new system still works.

use crate::mover::MovedItem;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MANIFEST: &str = "DataFilesMagic-links.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkRecord {
    pub original: String,
    /// Target path relative to the manifest root.
    pub target_rel: String,
    /// Original path relative to the primary profile (when inside it).
    #[serde(default)]
    pub profile_rel: Option<String>,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub file_count: u64,
    #[serde(default)]
    pub moved_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Manifest {
    version: u32,
    written_at: i64,
    items: Vec<LinkRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelinkItem {
    /// Where the junction should be (resolved for the current profile).
    pub original: String,
    pub target: String,
    pub owner: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub moved_at: i64,
    /// linked | ready | exists | other_link | target_missing
    pub status: String,
}

fn strip_ci(path: &str, base: &str) -> Option<String> {
    let p = path.trim_end_matches('\\');
    let b = base.trim_end_matches('\\');
    if p.len() > b.len() + 1
        && p[..b.len()].eq_ignore_ascii_case(b)
        && p.as_bytes()[b.len()] == b'\\'
    {
        Some(p[b.len() + 1..].to_string())
    } else {
        None
    }
}

/// Rewrites the manifest in `root` from the moved-items list (only items
/// whose target lives under `root`). Never fails loudly - best effort.
pub fn write_manifest(root: &Path, items: &[MovedItem], primary_profile: &Path) {
    let root_s = root.to_string_lossy().trim_end_matches('\\').to_string();
    if root_s.is_empty() || !root.is_dir() {
        return;
    }
    let prof = primary_profile.to_string_lossy().to_string();
    let recs: Vec<LinkRecord> = items
        .iter()
        .filter_map(|m| {
            let rel = strip_ci(&m.target, &root_s)?;
            Some(LinkRecord {
                original: m.original.clone(),
                target_rel: rel,
                profile_rel: strip_ci(&m.original, &prof),
                owner: m.owner.clone(),
                size_bytes: m.size_bytes,
                file_count: m.file_count,
                moved_at: m.moved_at,
            })
        })
        .collect();
    let path = root.join(MANIFEST);
    if recs.is_empty() {
        // Keep an existing manifest (e.g. from the old Windows install)
        // until something new is moved - never wipe it implicitly.
        return;
    }
    // Merge with records already in the file that are not in the DB
    // (the previous Windows install's moves not yet re-linked).
    let mut all = recs;
    if let Some(old) = read_records(root) {
        for o in old {
            if !all
                .iter()
                .any(|r| r.target_rel.eq_ignore_ascii_case(&o.target_rel))
                && root.join(&o.target_rel).is_dir()
            {
                all.push(o);
            }
        }
    }
    let m = Manifest {
        version: 1,
        written_at: chrono::Local::now().timestamp(),
        items: all,
    };
    if let Ok(json) = serde_json::to_string_pretty(&m) {
        let tmp = root.join(format!("{}.tmp", MANIFEST));
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

/// Drops one record (after "Move back" restored the data to C:).
pub fn forget_in_manifest(root: &Path, target: &str) {
    let Some(mut recs) = read_records(root) else {
        return;
    };
    let root_s = root.to_string_lossy().trim_end_matches('\\').to_string();
    let Some(rel) = strip_ci(target, &root_s) else {
        return;
    };
    recs.retain(|r| !r.target_rel.eq_ignore_ascii_case(&rel));
    let m = Manifest {
        version: 1,
        written_at: chrono::Local::now().timestamp(),
        items: recs,
    };
    if let Ok(json) = serde_json::to_string_pretty(&m) {
        let _ = std::fs::write(root.join(MANIFEST), json);
    }
}

fn read_records(root: &Path) -> Option<Vec<LinkRecord>> {
    let text = std::fs::read_to_string(root.join(MANIFEST)).ok()?;
    let m: Manifest = serde_json::from_str(&text).ok()?;
    Some(m.items)
}

fn same_path(a: &Path, b: &Path) -> bool {
    let n = |p: &Path| {
        p.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    n(a) == n(b)
}

/// Lists the manifest in `root` with the current state of each link.
pub fn scan(root: &Path, primary_profile: &Path) -> Result<Vec<RelinkItem>, String> {
    let recs = read_records(root).ok_or_else(|| {
        format!(
            "no {} found in {} - choose the folder you used as the move target",
            MANIFEST,
            root.display()
        )
    })?;
    Ok(recs
        .into_iter()
        .map(|r| {
            let original = match &r.profile_rel {
                Some(rel) => primary_profile.join(rel),
                None => PathBuf::from(&r.original),
            };
            let target = root.join(&r.target_rel);
            let status = if !target.is_dir() {
                "target_missing"
            } else if crate::mover::is_link(&original) {
                match std::fs::read_link(&original) {
                    Ok(t) if same_path(&t, &target) => "linked",
                    _ => "other_link",
                }
            } else if !original.exists() {
                "ready"
            } else if std::fs::read_dir(&original)
                .map(|mut d| d.next().is_none())
                .unwrap_or(false)
            {
                "ready"
            } else {
                "exists"
            };
            RelinkItem {
                original: original.to_string_lossy().to_string(),
                target: target.to_string_lossy().to_string(),
                owner: r.owner,
                size_bytes: r.size_bytes,
                file_count: r.file_count,
                moved_at: r.moved_at,
                status: status.to_string(),
            }
        })
        .collect())
}

/// Creates the junction `original -> target`. With `replace_existing`
/// a non-empty folder at `original` (fresh data the app created on the
/// new system) is renamed to `<name>.dfm-old-<stamp>` first - never deleted.
pub fn relink_one(original: &Path, target: &Path, replace_existing: bool) -> Result<String, String> {
    if !target.is_dir() {
        return Err(format!("moved data not found: {}", target.display()));
    }
    if crate::classifier::is_protected_path(original) {
        return Err(format!("protected location: {}", original.display()));
    }
    let mut note = String::new();
    if crate::mover::is_link(original) {
        match std::fs::read_link(original) {
            Ok(t) if same_path(&t, target) => return Ok("already linked".into()),
            _ => {
                return Err(format!(
                    "{} is already a link to somewhere else",
                    original.display()
                ))
            }
        }
    }
    if original.exists() {
        let empty = std::fs::read_dir(original)
            .map(|mut d| d.next().is_none())
            .unwrap_or(false);
        if empty {
            std::fs::remove_dir(original).map_err(|e| e.to_string())?;
        } else if replace_existing {
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let mut aside = original.as_os_str().to_os_string();
            aside.push(format!(".dfm-old-{}", stamp));
            let aside = PathBuf::from(aside);
            std::fs::rename(original, &aside).map_err(|e| {
                format!("in_use: close the program that uses {} ({})", original.display(), e)
            })?;
            note = format!("existing folder kept as {}", aside.display());
        } else {
            return Err(format!(
                "exists: {} already has data on this system",
                original.display()
            ));
        }
    }
    if let Some(parent) = original.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    crate::mover::make_junction(original, target)?;
    Ok(note)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_roundtrip_relative_to_profile() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("DFM");
        std::fs::create_dir_all(root.join(r"AppData\Local\Foo")).unwrap();
        let items = vec![MovedItem {
            original: r"C:\Users\Old\AppData\Local\Foo".into(),
            target: root.join(r"AppData\Local\Foo").to_string_lossy().to_string(),
            size_bytes: 1,
            file_count: 1,
            moved_at: 1,
            owner: "Foo".into(),
            leftover: String::new(),
            ok: true,
        }];
        write_manifest(&root, &items, Path::new(r"C:\Users\Old"));
        let list = scan(&root, Path::new(r"C:\Users\New")).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].original, r"C:\Users\New\AppData\Local\Foo");
        assert!(list[0].target.ends_with(r"AppData\Local\Foo"));
    }
}
