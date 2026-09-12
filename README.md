# Data&Files Magic

A safe, **analysis-only** disk and app-data analyzer for Windows — built with
Tauri 2, Rust, React and TypeScript.

![screenshot](docs/screenshot.png)

> **Analysis only — nothing is deleted automatically.**
> v0.1 only scans, classifies and reports. It never deletes, moves, edits the
> registry, creates symlinks/junctions, runs uninstallers or performs automatic
> online lookups.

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
- Exports reports as TXT or JSON.
- English / Latvian / Russian UI, dark & light themes, accent colors.
- Resizable, hideable table columns that persist across restarts (SQLite).

## Safety rules

See [SAFETY_RULES.md](SAFETY_RULES.md). Short version: read-only by design.
The only write operations are its own SQLite database in app-data and report
files you explicitly export.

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
  locales/      en / lv / ru translations
  lib/lookup/   lookup provider architecture (online = placeholder, OFF)
src-tauri/      Rust backend
  src/platform/ windows.rs / linux.rs / mock.rs abstraction
test-fixtures/  safe mock folder tree for tests
scripts/        locale validation script
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [TRANSLATIONS.md](TRANSLATIONS.md).
Privacy-first: pull requests must not add destructive actions or hidden
network calls.

## Author

Created by **Jazeks** — [github.com/Jazekss](https://github.com/Jazekss)

If this project helps you, a "Buy me a coffee" / Ko-fi / GitHub Sponsors
link will be added later.

## License

[MIT](LICENSE)
