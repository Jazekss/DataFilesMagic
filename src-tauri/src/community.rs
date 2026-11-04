//! Community folder-identity rules.
//!
//! A small JSON database (`rules/folders.json` in the repository) that maps
//! well-known folder names (e.g. `AppData\Roaming\discord`) to the app or
//! game that owns them. A copy is compiled into the binary so it works
//! offline; when the user enables "online lookup" the app downloads the
//! latest copy from GitHub. Nothing is ever sent - it is a plain download.
//!
//! Anyone can extend the list with a pull request (see CONTRIBUTING.md).

use crate::types::ScanReport;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Built-in snapshot of the community rules shipped with this version.
pub const BUILTIN: &str = include_str!("../../rules/folders.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    /// Folder name, case-insensitive. A trailing `*` matches a prefix.
    pub folder: String,
    /// Display name of the owning app/game.
    pub owner: String,
    /// "app" | "game" | "cache" | "save"
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
    /// Optional parent folder name the rule is limited to
    /// ("Local", "Roaming", "LocalLow", "Documents", "Ubisoft", ...).
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub publisher: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleFile {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub updated: Option<String>,
    pub rules: Vec<Rule>,
}

pub fn parse(json: &str) -> Result<RuleFile, String> {
    let f: RuleFile = serde_json::from_str(json).map_err(|e| e.to_string())?;
    if f.rules.is_empty() {
        return Err("rule file has no rules".to_string());
    }
    Ok(f)
}

/// Downloaded rules (when present and valid) layered over the built-in set.
pub fn effective_rules(downloaded: Option<&str>) -> Vec<Rule> {
    let mut map: HashMap<(String, String), Rule> = HashMap::new();
    let mut add = |rules: Vec<Rule>| {
        for r in rules {
            let key = (
                r.folder.to_lowercase(),
                r.parent.clone().unwrap_or_default().to_lowercase(),
            );
            map.insert(key, r);
        }
    };
    if let Ok(f) = parse(BUILTIN) {
        add(f.rules);
    }
    if let Some(Ok(f)) = downloaded.map(parse) {
        add(f.rules);
    }
    map.into_values().collect()
}

fn matches(rule: &Rule, name: &str, parent: &str) -> bool {
    let rf = rule.folder.to_lowercase();
    let name_ok = match rf.strip_suffix('*') {
        Some(prefix) => name.starts_with(prefix),
        None => name == rf,
    };
    if !name_ok {
        return false;
    }
    match &rule.parent {
        Some(p) => p.eq_ignore_ascii_case(parent),
        None => true,
    }
}

fn split_name_parent(path: &str) -> (String, String) {
    let parts: Vec<&str> = path
        .trim_end_matches(['\\', '/'])
        .split(['\\', '/'])
        .filter(|s| !s.is_empty())
        .collect();
    let name = parts.last().copied().unwrap_or("").to_lowercase();
    let parent = if parts.len() >= 2 {
        parts[parts.len() - 2].to_string()
    } else {
        String::new()
    };
    (name, parent)
}

/// Finds the rule for a folder path (name + immediate parent).
pub fn find<'a>(rules: &'a [Rule], path: &str) -> Option<&'a Rule> {
    let (name, parent) = split_name_parent(path);
    if name.is_empty() {
        return None;
    }
    // A parent-specific rule beats a generic one.
    rules
        .iter()
        .filter(|r| matches(r, &name, &parent))
        .max_by_key(|r| r.parent.is_some() as u8)
}

/// Fills in owners for folders that no other signal could attribute.
/// Never touches protected (red) rows or rows that already have an owner.
pub fn apply(report: &mut ScanReport, rules: &[Rule]) {
    if rules.is_empty() {
        return;
    }
    for f in &mut report.folders {
        if f.owner_app.is_some() || f.risk == "red" {
            continue;
        }
        if let Some(r) = find(rules, &f.path) {
            f.owner_app = Some(r.owner.clone());
            f.owner_source = Some("community".to_string());
            f.confidence = f.confidence.max(70);
            if f.owner_vendor.is_none() {
                f.owner_vendor = r.publisher.clone();
            }
            match r.kind.as_deref() {
                Some("game") if f.detected_type == "unknown" => {
                    f.detected_type = "game_data".to_string()
                }
                Some("app") if f.detected_type == "unknown" => {
                    f.detected_type = "app_data".to_string()
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_parses() {
        let f = parse(BUILTIN).expect("builtin rules must be valid JSON");
        assert!(f.rules.len() > 50);
    }

    #[test]
    fn finds_by_name_and_parent() {
        let rules = effective_rules(None);
        let r = find(&rules, r"C:\Users\x\AppData\Roaming\discord").unwrap();
        assert_eq!(r.owner, "Discord");
        assert!(find(&rules, r"C:\Users\x\AppData\Roaming\nope-xyz").is_none());
    }
}
