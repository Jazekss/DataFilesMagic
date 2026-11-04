# Safety Rules

These rules are non-negotiable and apply to every version and every pull
request.

## Always

The app **never**:

- deletes, moves or modifies anything without an explicit user action and
  confirmation dialog;
- touches **RED** locations (see below) - by hard rule, not by score;
- writes to or modifies the registry;
- runs uninstallers except when the user clicks *Uninstall* (the vendor's
  own uninstaller from the registry is started);
- sends data anywhere. The only network access is the optional, opt-in
  download of the community folder list (`rules/folders.json`) from GitHub
  and links the user clicks (web search, GitHub issue);
- follows symlinks/junctions during scans.

## Move to another drive (junctions)

- Only on explicit right-click → *Move to other drive* + confirmation that
  the owning program is closed.
- The source is first renamed (lock test); if anything holds files open,
  the move stops before copying.
- Copy is verified (file count + total bytes) before the junction is
  created. Any failure before deleting the old copy rolls back completely.
- Folders containing links/junctions, already-linked folders, RED
  locations and same-drive targets are refused.
- Every move is recorded in the app database and can be reversed
  (*Move back*).

## RED = untouchable

`C:\Windows`, `WinSxS`, `System32`, `WindowsApps`, `ProgramData\Microsoft`,
`AppData\Local\Packages`, browser profiles with passwords/sessions, driver
and antivirus folders are **RED**. They are excluded from every cleanup,
move or delete action.

## Future delete actions

- Any delete action applies to **GREEN** items only and requires explicit
  user confirmation per action.
- A backup/`_DELETE_TEST` rename step precedes any real delete.
- Tests must remain non-destructive: mock fixtures only, no registry
  writes, no network.

## Uninstall + leftovers (v0.3)

- Starts only from right-click → *Uninstall + remove leftovers…*; the
  vendor's own uninstaller runs first.
- Leftovers are listed with checkboxes; nothing is removed until the user
  confirms. Paths are re-validated in the backend: RED locations, zone
  roots (`AppData\Roaming`, `Documents`, `My Games`...) and shared folder
  names (`Microsoft`, `Google`, `Temp`...) are always refused.
- Folders go to the **Recycle Bin**. Registry keys (only
  `HKCU|HKLM\SOFTWARE\<Vendor>\...` and the app's own `Uninstall\<id>`
  entry) are exported to a `.reg` backup before `reg delete`.
- Unchecked items can be moved to a folder the user picks each time, into
  `<folder>\<App name>\` with an info file (name, version, original paths).

## Re-link after reinstall

- Every move writes `DataFilesMagic-links.json` to the move target folder.
- Re-linking never deletes: an existing non-empty folder is renamed to
  `<name>.dfm-old-<date>` only when the user ticks *replace existing*.

## Online identification

- Optional (Settings, on by default): only the cleaned folder name of
  unidentified portable apps/games is sent to the public Steam store
  search and Wikipedia search APIs. Never a path or user name. Cached.
