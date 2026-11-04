# Contributing

Thanks for helping! Quick guide:

## Setup

```sh
git clone https://github.com/Jazekss/DataFilesMagic.git   # your fork
cd DataFilesMagic
npm install
npm run tauri dev
```

Fork the repo, create a feature branch, keep changes focused.

## Rules

- **Privacy-first and safety-first.** PRs must not add destructive
  actions, hidden network calls, or weaken a RED protection rule.
  Any new cleanup/delete behavior needs a safety review and stays behind
  explicit user confirmation.
- Follow [SAFETY_RULES.md](SAFETY_RULES.md).
- Run before submitting:
  `npm test`, `npm run lint`, `npm run build`,
  `cargo fmt --check`, `cargo clippy`, `cargo test`.
- New UI strings go into `src/locales/en.json` first — see
  [TRANSLATIONS.md](TRANSLATIONS.md).

## Adding a folder to the community list (no coding needed)

`rules/folders.json` tells the app which program owns a folder. Every user
with *Download community folder list* enabled gets your entry within a day.

```json
{ "folder": "discord", "parent": "Roaming", "owner": "Discord", "type": "app", "publisher": "Discord Inc." }
```

- `folder` - folder name (case-insensitive). `Foo*` matches names starting
  with `Foo`.
- `parent` - optional; the folder it sits in (`Local`, `Roaming`,
  `LocalLow`, `Documents`, `ProgramData`, `Saved Games`, or a vendor folder
  like `Ubisoft`).
- `owner` - app or game name shown in the app.
- `type` - `app`, `game`, `cache` or `save`.
- `publisher` - optional.

Edit the file directly on GitHub (pencil icon → *Propose changes*) or open
an issue - the app's *Suggest to community* menu item pre-fills one for you.
Only add folders you are sure about; never include usernames or full paths.

## Adding a cleanup / risk rule

Rules live in `src-tauri/src/classifier.rs`:

1. Add a name/path pattern to `green_name`, `yellow_name`,
   `PROTECTED_PREFIXES` or `PROTECTED_CONTAINS`.
2. Add a unit test covering it.
3. Explain *why* the level is safe — cache/temp/log only for GREEN.
   When in doubt, classify YELLOW.

## Adding a translation

See [TRANSLATIONS.md](TRANSLATIONS.md).

## Tests

Tests must stay non-destructive: use `test-fixtures/`, never the real
registry, file system outside fixtures, or the network.
