# Data&Files Magic

A safe disk and app-data manager for Windows: find out **what is taking
space on C:**, **which app or game owns every folder** in AppData, Documents
and elsewhere, and **move big folders to another drive** without breaking
the programs that use them. Built with Tauri 2, Rust, React and TypeScript.

![Data&Files Magic](docs/screenshot.png)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-%E2%98%95-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jazeknom)

## Download

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20installer-4d7cff?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Jazekss/DataFilesMagic/releases/latest)

**How to install (Windows 10/11, 64-bit):**

1. Open the [latest release](https://github.com/Jazekss/DataFilesMagic/releases/latest)
   and under **Assets** click the file ending in **`_x64-setup.exe`**.
2. Run the downloaded file. Windows may show *"Windows protected your PC"*
   because the installer is not code-signed yet - click **More info →
   Run anyway**.
3. Follow the installer. Data&Files Magic appears in the Start menu.

The app tells you in its title bar when a new version is out (from
1.0.0-alpha.6 it downloads the update in the background and only asks for a
restart). This is an
**alpha** version: it is safe (nothing is deleted or moved without your
confirmation), but features still change.

> **Nothing is deleted or moved without your confirmation.**
> Protected system locations (RED) can never be touched.

## What's new in 1.0.0-alpha.6

- **Updates in place:** a new version downloads in the background, then
  *Restart now* or *After closing* - no uninstalling, no installer wizard.
  Every download is checked against its SHA-256.
- Fixed: Steam games (e.g. Counter-Strike 2) repeated endlessly in the
  Uninstall list.
- Steamworks Common Redistributables is no longer listed as a game.
- The app closes completely when its window is closed.
- The window can be dragged by the whole title bar.

Coming from an older version: install this one by hand once.

## What it does

- Scans drives, user folders, `AppData` (Local / Roaming / LocalLow),
  `Documents`, `Downloads`, `Saved Games`, `ProgramData`, `Program Files`
  and any custom folder you add.
- Sizes folders, counts files, finds your largest folders and files.
- Classifies every folder into a risk level:
  - **GREEN** — safe-to-clean candidates (cache, temp, logs, crash dumps,
    GPUCache, launcher caches…)
  - **YELLOW** — review first (saves, game data, downloads, unknown folders)
  - **RED** — protected system areas (Windows, WinSxS, WindowsApps, browser
    profiles with passwords/sessions…). RED items never appear in Safe Cleanup
    and can never be deleted by this app.
- Lists installed desktop apps from the registry and Microsoft Store apps
  (read-only).
- Recognizes Unreal / Unity / Ren'Py / Electron / launcher data patterns and
  attributes folders to their owner app.
- **Manual owner assignment:** right-click an unknown folder → *Assign to
  app / game* → pick from detected apps, or choose the program's `.exe`.
- **Community folder list:** a built-in list of well-known folders
  (`rules/folders.json`), optionally updated daily from GitHub. Anyone can
  add entries - see [Contributing](#contributing). Nothing is ever uploaded.
- **Move to another drive:** right-click a folder → *Move to other drive
  (link)*. The folder is copied to your chosen target with the same
  structure (`C:\Users\you\AppData\Local\X` → `D:\DFM\AppData\Local\X`),
  verified, and replaced by a directory junction, so the program keeps
  working. Every move is listed in Settings and can be moved back.
- Exports reports as TXT or JSON.
- 11 languages: English, Latvian, Latgalian, Lithuanian, Estonian, Polish,
  German, Swedish, Norwegian, Ukrainian, Russian - plus community packs.
- Dark & light themes, accent colors.
- Resizable, hideable table columns that persist across restarts (SQLite).

## How "Move to other drive" works

1. You choose a target folder once (Settings → *Move to other drive*, or
   the first time you move something), e.g. `D:\DFM`.
2. Before moving, the app checks whether the folder is in use (open files,
   running programs) and asks you to close the program.
3. The folder is renamed to `X.dfm-moving` (this fails if anything is still
   open - nothing is changed then), copied with `robocopy`, and the copy is
   verified (file count + bytes).
4. A junction is created at the original path pointing to the new place.
   Programs read and write through it transparently - settings changes,
   saves, caches all land on the new drive.
5. The old copy is deleted. Any failure before step 5 rolls everything back.

Multiple Windows users: the primary user's folders go to
`<target>\AppData\…` / `<target>\Documents\…`; other users' folders go to
`<target>\Users\<name>\…` so nothing collides.

Keep the target drive connected: if it is missing, programs that use a moved
folder will not find their data until the drive is back.

## Safety rules

See [SAFETY_RULES.md](SAFETY_RULES.md). Plans: [docs/ROADMAP.md](docs/ROADMAP.md).

## Development setup

Requirements: Node.js 20+, Rust (stable), Windows 10/11 with WebView2.

```sh
npm install        # install frontend deps
npm run dev        # browser dev server on http://localhost:5199 (demo data)
npm run tauri dev  # full desktop app (real Windows scan)
npm run tauri build # release build → src-tauri/target/release
```

## Tests & checks

```sh
npm test           # locale validation + vitest unit tests
npm run lint       # eslint
npm run build      # tsc + vite production build
cargo fmt --check  # rust formatting
cargo clippy       # rust lints
cargo test         # rust tests (fixture-based, read-only)
```

Run `cargo` commands inside `src-tauri/`.

All tests are safe: they use `test-fixtures/` mock folders, never touch the
registry, never delete anything and never use the network.

## Project layout

```
src/            React + TypeScript frontend
  locales/      bundled translations (en.json is the source)
  lib/lookup/   lookup provider architecture
rules/          community folder list + publisher list - PRs welcome
langs/          downloadable community language packs
docs/           roadmap, spec, release steps
src-tauri/      Rust backend
  src/platform/ windows.rs / linux.rs / mock.rs abstraction
  src/mover.rs  move-to-drive + junction (rollback-safe)
  src/community.rs community rules matching
test-fixtures/  safe mock folder tree for tests
scripts/        locale validation script
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [TRANSLATIONS.md](TRANSLATIONS.md).
The easiest way to help: add folders you recognise to
[`rules/folders.json`](rules/folders.json), or use *Suggest to community* in
the app after assigning a folder manually - it opens a pre-filled GitHub
issue. Privacy-first: pull requests must not add hidden network calls or
weaken the RED protection.

## Author & credits

Created by **Jazeks** — [GitHub](https://github.com/Jazekss) ·
[JKdizains](https://jkdizains.lv)

Forks and contributions are very welcome - this project is Windows-only by
design (the full system drive is mostly a Windows problem), but ports to
other systems are welcome too. **If you fork or build on it, please keep the
author block and the "Buy me a coffee" link in the app's sidebar and About
section** - add yourself next to it in [CONTRIBUTORS.md](CONTRIBUTORS.md).
The MIT license also requires keeping the copyright notice.

If this project saves you some disk space, you can
[buy me a coffee ☕](https://buymeacoffee.com/jazeknom).

## License

[MIT](LICENSE)
