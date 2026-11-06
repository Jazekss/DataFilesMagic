# Releasing a new version

The app checks `https://api.github.com/repos/Jazekss/DataFilesMagic/releases/latest`
once a day. When the release tag is newer than the running version, an
"Update x.y.z" button appears in the title bar and opens the release page.
This only works while the repository is **public**.

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml` (all three the same, e.g. `0.3.0`).
2. Build the installer: `npx tauri build`. The installers land in
   `src-tauri/target/release/bundle/` (`nsis/*.exe`, `msi/*.msi`).
3. On GitHub: **Releases → Draft a new release**, tag `v0.3.0`, title
   `Data&Files Magic 0.3.0`, write what changed, attach the `.exe`
   (and `.msi`), publish.

## Data the app downloads (no release needed)

Pushed to the `main` branch, picked up by "Update now" or the daily sync:

| File | What |
| --- | --- |
| `rules/folders.json` | community folder → owner rules |
| `rules/publishers.txt` | community publisher list (`Name = alias, alias`) |
| `langs/index.json` + `langs/<id>.json` | language packs (see TRANSLATIONS.md) |
