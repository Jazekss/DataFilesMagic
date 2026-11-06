# Data&Files Magic — Specification (v0.1)

## Goal

Data&Files Magic is a **safe Windows system, application and game-data
manager**. The long-term direction includes management features — cleanup,
save backups, folder moves with junctions, uninstall-leftovers handling and
install snapshots (see [ROADMAP.md](ROADMAP.md)) — always behind strict confirmation and
undo information.

v0.1 is **analysis only**: no deleting, moving, registry edits, junctions,
uninstallers or automatic online lookups. Nothing on the user's machine is
changed besides this app's own SQLite database and exported reports.

## Tech stack

- Tauri 2 (Windows-first, custom dark title bar, `decorations: false`)
- Rust backend: scanner, classifier, registry reader, SQLite (rusqlite/bundled)
- React + TypeScript frontend, CSS variables for theming
- SQLite for scan history, settings and table column prefs

## UI

Windows 11-style compact dark UI (default), light theme available.
Layout: custom title bar → drive strip → sidebar + content → status bar.
Sections: Dashboard, Scan, Apps & Games, AppData, Large Files,
Unknown Folders, Folder Groups, Safe Cleanup, Settings.

All table sections share one unified `TableShell`/`DataTable` system with
optional underline `Tabs` (horizontal wheel-scroll when overflowing), an
inline info line, and identical column behaviour everywhere.

## Scanning

- Async background thread, cancel token, progress events
  (`scan-progress`), access-denied is logged and skipped — never fatal.
- Symlinks/junctions are never followed.
- Protected (RED) folders are recorded but never scanned deep.

## Risk classification

- **GREEN**: cache, temp, logs, Crashpad/CrashDumps, GPUCache, Code Cache,
  webcache, DXCache/GLCache/ComputeCache/D3DSCache, browser temp cache,
  launcher cache, temp build cache.
- **YELLOW**: SaveGames, user data, game saves, unknown app folders,
  downloads, launcher downloads, old app folders, Ren'Py saves, Unity data,
  Unreal data, Electron/Chromium profiles.
- **RED**: `C:\Windows*`, `Program Files\WindowsApps`, `ProgramData\Microsoft`,
  `AppData\Local\Packages`, browser profile folders holding
  passwords/sessions, driver and AV/security folders.

RED items never appear in Safe Cleanup and can never receive a destructive
action.

## Apps & Games

- Registry uninstall entries: HKLM 64-bit, HKLM WOW6432Node, HKCU.
- Microsoft Store apps listed read-only via `Get-AppxPackage`; moving
  disabled with a visible safety warning.
- Portable apps: user-defined folders; detection by exe/manifests/
  package.json/tauri.conf.json (heuristics, extended in later versions).

## Tables

All large tables: resizable columns with visible header separators and
resize handles, column drag-to-reorder, header right-click menu
(Hide / Show columns / Reset width / Reset layout), persisted
width/visibility/order in `table_layouts`, horizontal + vertical scroll,
sticky header, sticky right-hand Risk column, ellipsis + full-text tooltip,
row/cell right-click context menu (copy cell/name/path/parent/row,
open folder, mark as ignored).

## Storage

SQLite at `<app-data>/datafiles_magic.db`. Tables: `scan_targets`,
`scan_results`, `known_apps`, `known_folders`, `ignored_paths`,
`cleanup_rules`, `risk_rules`, `user_labels`, `backups`,
`app_registry_entries`, `settings`, `table_layouts`.

## Localization

`src/locales/{en,lv,ru}.json`. All UI strings are keyed; a validation
script (`scripts/validate-locales.mjs`, part of `npm test`) enforces key
parity with `en.json`.

## Platform modes

`src-tauri/src/platform/`: `windows` (real), `linux` (dev stubs), `mock`
(demo data). Non-Windows runs always show a "Demo/Linux dev mode" banner
and never present Linux paths as a Windows scan.

## Privacy

- Online lookup is a placeholder and OFF by default.
- Any future lookup may only send a folder name + parent/subfolder hints:
  never a full path, username or file list; the query is shown to the user
  before sending.
