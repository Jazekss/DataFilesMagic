//! Known-publisher database: maps well-known folder/vendor names to a
//! canonical owner label. Used as a last-resort attribution for folders
//! that registry/launcher/version-info matching left unowned (e.g. a bare
//! "Microsoft Visual Studio" or "NVIDIA" directory).
//!
//! Users extend the database via Settings (one `Name = alias1, alias2`
//! line per entry); custom entries are merged over the built-in list.

/// One normalized alias -> canonical publisher name.
pub struct PubEntry {
    pub canonical: String,
    pub norm_alias: String,
}

fn norm(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Built-in database of major app/game publishers. Aliases are matched
/// against normalized folder names - keep them distinctive.
const BUILTIN: &[(&str, &[&str])] = &[
    (
        "Microsoft",
        &["microsoft", "msft", "visualstudio", "dotnet"],
    ),
    ("Adobe", &["adobe", "adobesystems"]),
    ("Autodesk", &["autodesk"]),
    ("Google", &["google", "googlellc", "googlechrome"]),
    ("Mozilla", &["mozilla", "mozillafoundation", "firefox"]),
    ("Apple", &["apple", "appleinc", "applecomputer"]),
    ("Valve", &["valve", "steam", "valvecorporation"]),
    ("Epic Games", &["epicgames", "epicgameslauncher"]),
    (
        "Activision Blizzard",
        &[
            "activision",
            "blizzard",
            "blizzardenertainment",
            "blizznet",
            "battlenet",
        ],
    ),
    (
        "Electronic Arts",
        &["electronicarts", "eagames", "origin", "eadesktop"],
    ),
    ("Ubisoft", &["ubisoft", "ubisoftconnect"]),
    (
        "CD Projekt",
        &["cdprojekt", "cdprojektred", "gog", "gogcom", "goggalaxy"],
    ),
    ("Rockstar Games", &["rockstar", "rockstargames", "taketwo"]),
    ("Bethesda", &["bethesda", "bethesdasoftworks", "zenimax"]),
    ("Square Enix", &["squareenix"]),
    ("Bandai Namco", &["bandainamco", "bandai", "namco"]),
    ("Capcom", &["capcom"]),
    ("SEGA", &["sega"]),
    ("2K Games", &["2kgames"]),
    ("Paradox Interactive", &["paradox", "paradoxinteractive"]),
    ("Mojang", &["mojang", "minecraft"]),
    ("Riot Games", &["riotgames", "riot"]),
    ("Gaijin Entertainment", &["gaijin", "warthunder"]),
    ("Wargaming", &["wargaming", "wargamingnet", "worldoftanks"]),
    ("Larian Studios", &["larian", "larianstudios"]),
    ("Bohemia Interactive", &["bohemia", "bohemiainteractive"]),
    ("Frontier", &["frontier", "frontierdevelopments"]),
    ("Crytek", &["crytek"]),
    ("id Software", &["idsoftware"]),
    ("NVIDIA", &["nvidia", "nvidiacorporation"]),
    ("AMD", &["amd", "advancedmicrodevices", "ati"]),
    ("Intel", &["intel", "intelcorporation"]),
    ("JetBrains", &["jetbrains"]),
    ("Unity Technologies", &["unity", "unitytechnologies"]),
    ("Discord", &["discord", "discordinc"]),
    ("Figma", &["figma"]),
    ("Spotify", &["spotify"]),
    ("Slack", &["slack", "slacktechnologies"]),
    ("Dropbox", &["dropbox"]),
    ("Zoom", &["zoom", "zoomvideocommunications"]),
    ("Cisco", &["cisco", "webex"]),
    ("Oracle", &["oracle", "java"]),
    ("VMware", &["vmware", "broadcom"]),
    ("Docker", &["docker"]),
    ("GitHub", &["github"]),
    ("Atlassian", &["atlassian", "sourcetree"]),
    ("Blender Foundation", &["blender", "blenderfoundation"]),
    ("VideoLAN", &["videolan", "vlc"]),
    ("OBS Project", &["obsproject", "obsstudio", "obs"]),
    ("Telegram", &["telegram"]),
    ("Signal", &["signal"]),
    ("Proton", &["proton", "protonvpn", "protonmail"]),
    ("Malwarebytes", &["malwarebytes"]),
    ("Kaspersky", &["kaspersky", "kasperskylab"]),
    ("ESET", &["eset"]),
    ("Bitdefender", &["bitdefender"]),
    ("Avast", &["avast", "avg", "avira"]),
    ("Piriform", &["piriform", "ccleaner"]),
    ("TeamViewer", &["teamviewer"]),
    ("AnyDesk", &["anydesk"]),
    ("RARLAB", &["rarlab", "winrar"]),
    ("Igor Pavlov", &["7zip"]),
    ("FileZilla", &["filezilla"]),
    ("WinSCP", &["winscp"]),
    ("Notepad++", &["notepadplusplus", "notepad++"]),
    ("Discord PTB/Canary", &["discordptb", "discordcanary"]),
    ("Samsung", &["samsung"]),
    ("Logitech", &["logitech", "logi", "ghub"]),
    ("Razer", &["razer", "synapse"]),
    ("Corsair", &["corsair", "icue"]),
    ("SteelSeries", &["steelseries"]),
    (
        "ASUS",
        &["asus", "asustek", "aisuite", "armourycrate", "armoury"],
    ),
    ("MSI", &["msi", "microstar"]),
    ("Gigabyte", &["gigabyte"]),
    ("Creative", &["creative", "creativelabs"]),
    ("Realtek", &["realtek"]),
    ("HP", &["hp", "hewlettpackard"]),
    ("Dell", &["dell"]),
    ("Lenovo", &["lenovo"]),
    ("Opera", &["opera", "operasoftware", "operagx"]),
    ("Brave", &["brave", "bravesoftware"]),
    ("Vivaldi", &["vivaldi"]),
    ("Thunderbird", &["thunderbird"]),
    ("GIMP", &["gimp"]),
    ("Audacity", &["audacity"]),
    ("OBS/Streamlabs", &["streamlabs"]),
    ("IObit", &["iobit"]),
    ("Adobe Substance", &["substance", "allegorithmic"]),
];

/// Built-in publishers with their aliases (shown read-only in Settings).
pub fn builtin_list() -> Vec<(String, Vec<String>)> {
    BUILTIN
        .iter()
        .map(|(name, aliases)| {
            (
                name.to_string(),
                aliases.iter().map(|a| a.to_string()).collect(),
            )
        })
        .collect()
}

/// Parses user additions from the `publisherDb` setting. Format per line:
/// `Canonical Name = alias1, alias2` (aliases optional - the name itself
/// is always an alias). `#` lines are comments.
pub fn parse_custom(text: &str) -> Vec<(String, Vec<String>)> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let (name, aliases) = match line.split_once('=') {
                Some((n, a)) => (
                    n.trim().to_string(),
                    a.split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect(),
                ),
                None => (line.to_string(), Vec::new()),
            };
            if name.is_empty() {
                None
            } else {
                Some((name, aliases))
            }
        })
        .collect()
}

/// Builds the match index: built-in entries + user additions from the
/// `publisherDb` setting text. Custom entries override built-ins with the
/// same canonical name.
pub fn publisher_index(custom_text: &str) -> Vec<PubEntry> {
    let mut idx: Vec<PubEntry> = Vec::new();
    for (name, aliases) in BUILTIN {
        idx.push(PubEntry {
            canonical: name.to_string(),
            norm_alias: norm(name),
        });
        for a in *aliases {
            idx.push(PubEntry {
                canonical: name.to_string(),
                norm_alias: norm(a),
            });
        }
    }
    for (name, aliases) in parse_custom(custom_text) {
        idx.push(PubEntry {
            norm_alias: norm(&name),
            canonical: name.clone(),
        });
        for a in aliases {
            idx.push(PubEntry {
                norm_alias: norm(&a),
                canonical: name.clone(),
            });
        }
    }
    idx.retain(|e| !e.norm_alias.is_empty());
    idx
}

/// Matches a folder name against the publisher index.
/// Returns (canonical name, confidence): exact 85 > prefix 78 >
/// contains 68 (contains only for aliases of 5+ chars so "ea"/"2k" never
/// fire inside unrelated words like "steam").
pub fn match_publisher(name: &str, idx: &[PubEntry]) -> Option<(String, u8)> {
    let nn = norm(name);
    if nn.len() < 3 {
        return None;
    }
    let mut best: Option<(String, u8)> = None;
    for e in idx {
        let conf = if nn == e.norm_alias {
            85
        } else if nn.starts_with(&e.norm_alias) {
            78
        } else if e.norm_alias.len() >= 5 && nn.contains(&e.norm_alias) {
            68
        } else {
            continue;
        };
        if best.as_ref().map(|(_, c)| conf > *c).unwrap_or(true) {
            best = Some((e.canonical.clone(), conf));
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_known_publishers() {
        let idx = publisher_index("");
        assert_eq!(
            match_publisher("Microsoft Visual Studio", &idx).unwrap().0,
            "Microsoft"
        );
        assert_eq!(match_publisher("Adobe", &idx).unwrap().0, "Adobe");
        assert_eq!(
            match_publisher("NVIDIA Corporation", &idx).unwrap().0,
            "NVIDIA"
        );
        assert_eq!(
            match_publisher("Blizzard Entertainment", &idx).unwrap().0,
            "Activision Blizzard"
        );
    }

    #[test]
    fn does_not_match_unrelated() {
        let idx = publisher_index("");
        assert!(match_publisher("random_folder_xyz", &idx).is_none());
        // Short aliases (>=5 required for contains) never fire inside words.
        assert!(match_publisher("theatrical", &idx).is_none());
        assert!(match_publisher("easystreet", &idx).is_none());
    }

    #[test]
    fn custom_entries_extend_db() {
        let idx = publisher_index("MyCorp = mycorp, mc tools\n# comment\n");
        assert_eq!(match_publisher("MyCorp App", &idx).unwrap().0, "MyCorp");
        assert_eq!(
            match_publisher("MC Tools Helper", &idx).unwrap().0,
            "MyCorp"
        );
    }
}
