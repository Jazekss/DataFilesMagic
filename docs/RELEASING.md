# Releasing a new version

The app reads the repository's GitHub releases 15 s after the start and every
12 hours and offers the highest version (pre-releases included). It downloads
the `...setup.exe` asset in the background, checks it against GitHub's
SHA-256 digest and runs it with `/S /UPDATE /DFMSTART` (`src-tauri/src/selfupdate.rs`,
`src/lib/updater.ts`, `src-tauri/windows/hooks.nsh`).
Versions up to 1.0.0-alpha.5 only read `releases/latest` and open the page.
This only works while the repository is **public**.

## Version numbers

[Semantic versioning](https://semver.org): `MAJOR.MINOR.PATCH`, with an
optional pre-release tag while a version is not finished:

| Version | Meaning |
| --- | --- |
| `1.0.0-alpha`, `1.0.0-alpha.2` | early test builds, features still change |
| `1.0.0-beta`, `1.0.0-beta.2` | feature complete, being tested |
| `1.0.0-rc.1` | release candidate |
| `1.0.0` | finished release |

The order is `alpha < alpha.2 < beta < rc.1 < 1.0.0`, so the update button
works across all of them. Write `-alpha`, not `a` - `1.0.0a` is not a valid
version for Cargo/Tauri.

The installer is NSIS only (`.exe`). The MSI format cannot carry text
pre-release tags such as `-alpha`.

## Steps

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml`, e.g. `1.0.0-alpha.2`.
2. Build the installer: `npx tauri build`. It lands in
   `src-tauri/target/release/bundle/nsis/`.
3. On GitHub: **Releases → Draft a new release**, tag `v1.0.0-alpha.2`,
   title `Data&Files Magic 1.0.0-alpha.2`, write what changed, attach the
   `.exe`. Do not tick **Set as a pre-release** while every build is an
   alpha: `releases/latest` skips pre-releases, so versions up to
   1.0.0-alpha.5 would not get the update button.

## Data the app downloads (no release needed)

Pushed to the `main` branch, picked up by "Update now" or the daily sync:

| File | What |
| --- | --- |
| `rules/folders.json` | community folder → owner rules |
| `rules/publishers.txt` | community publisher list (`Name = alias, alias`) |
| `langs/index.json` + `langs/<id>.json` | language packs (see TRANSLATIONS.md) |
