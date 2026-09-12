# Safety Rules

These rules are non-negotiable and apply to every version and every pull
request.

## v0.1 — analysis only

The app **never**:

- deletes, moves, renames or modifies any file or folder outside its own
  app-data directory;
- writes to or modifies the registry;
- creates symlinks, junctions or hardlinks;
- runs uninstallers or any external command with side effects
  (only read-only queries: registry reads, `Get-AppxPackage`, file-manager
  and browser opens);
- performs automatic network requests — online lookup is a disabled
  placeholder;
- follows symlinks/junctions during scans;
- descends into protected (RED) folders without need.

The only writes: its own SQLite database and report files the user
explicitly exports via a save dialog.

## RED = untouchable

`C:\Windows`, `WinSxS`, `System32`, `WindowsApps`, `ProgramData\Microsoft`,
`AppData\Local\Packages`, browser profiles with passwords/sessions, driver
and antivirus folders are **RED**. They are excluded from every current or
future cleanup/move/delete action by hard rule, not by confidence score.

## Future versions

- Any delete action applies to **GREEN** items only and requires explicit
  user confirmation per action.
- A backup/`_DELETE_TEST` rename step precedes any real delete (v0.3).
- Registry metadata updates stay optional and expert-only (v0.6).
- Tests must remain non-destructive: mock fixtures only, no registry
  writes, no network.
