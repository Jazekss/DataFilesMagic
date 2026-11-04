# Roadmap

Data&Files Magic is a safe Windows system, application and game-data
manager. v0.1 is analysis-only — nothing is deleted, moved or changed.
Management arrives step by step, always behind explicit confirmation.

## v0.1 — Analysis only (done)
- Async folder scanning with cancel + progress
- GREEN / YELLOW / RED classification
- Dashboard: drives, largest folders/files, protected areas
- Safe Cleanup candidate list (report only — no actions)
- Installed apps (registry) + Windows Apps (read-only)
- AppData pattern detection (Unreal, Unity, Ren'Py, Electron, launchers)
- Post-scan owner attribution (install location + name match)
- Folder Groups view + custom roots
- Compact tabbed table UI; resizable/hideable/reorderable columns
- Export TXT / JSON
- en / lv / ru localization, dark/light themes, accent colors

## v0.2 — Identification + move (current)
- Manual owner assignment (installed apps list or .exe picker)
- Community folder list (`rules/folders.json`), daily download, opt-in
- "Suggest to community" (pre-filled GitHub issue)
- Move folders to another drive with junction, mirrored structure,
  lock test, verification, rollback, moved-items list and *Move back*

## v0.3 — Uninstall, relink, identification (done)
- Uninstall + leftovers: vendor uninstaller, leftover folders/registry
  keys with checkboxes, Recycle Bin + .reg backup, keep chosen items in a
  user-picked folder with an info file (name, version, original paths)
- Uninstall page: every program/game/portable with install + data size
- Relink after Windows reinstall (`DataFilesMagic-links.json` manifest)
- Game vs program detection (launchers, publishers, repacks, engine files)
- Portable app/game discovery (`X:\Games`, `X:\Portable`, ...)
- Background online identification (Steam / Wikipedia, names only)
- "New since last scan" for folders and apps; moved-link badges
- Scan results as an expandable tree; vendor folders grouped
- One C:\ scan fills AppData / Documents / Program Files views

## v0.2+ — Identification (remaining)
- Better app/game owner matching (offline rules database)
- Portable apps detection
- Steam / Epic / GOG / Vortex detection
- Leftover detection (folders whose owning app is gone)
- User labels; ignore / known-folder lists

## v0.3 — Safe actions
- Backup saves before touching anything
- Rename-to-`_DELETE_TEST` step
- Clean **GREEN** cache only, always with strict confirmation
- Restore ignored items
- Undo log

## v0.4 — App cleanup helper
- Uninstall-leftovers detection
- After-uninstall scan: find AppData / ProgramData / Documents /
  Saved Games remains
- Safe leftover cleanup: GREEN directly, YELLOW only with
  backup + confirmation, RED never touched
- Before/after uninstall comparison
- Undo/backup info recorded before any deletion

## v0.4b - Empty folders
- Detect "empty folder candidates": no files, or only ignorable system
  files (desktop.ini, thumbs.db, .DS_Store, ehthumbs.db)
- Exclude: Windows system folders, Program Files roots, active app
  folders, private/keep-marked folders, hidden config dirs
- Hidden/system files listed separately
- UI placeholder tab exists under Unknown folders

## v0.5 — Move / Restore
- Move cache/data folders to another drive
- Junction/symlink only with explicit confirmation
- `MovedItems` database of everything moved
- Restore moved folders, verify links
- Registry untouched by default

## v0.6 — Smart Install
- Installation snapshot before installing an app
- Detect newly created app data afterwards
- Managed app profiles
- Install monitoring (opt-in)

## v0.7 — Expert tools
- Optional registry metadata backup/update (expert mode, opt-in)
- Advanced app relocation
- Full restore plan required before any expert action

## Long-term
- Community language packs
- Community cleanup/risk rules
