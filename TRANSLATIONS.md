# Adding a translation

The UI is fully localized. Built-in languages: English, Latvian, Latgalian,
Lithuanian, Estonian, Polish, German, Swedish, Norwegian (bokmål),
Ukrainian, Russian. Corrections by native speakers are very welcome -
especially Latgalian, which is a first draft.

## The easy way (no build needed)

Users can drop a community language pack into the app's `langs` folder:

1. In the app: **Settings → Open langs folder**. The folder opens in
   Explorer and contains `en.template.json`.
2. Copy `en.template.json` → `de.json` (the file stem becomes the
   language id).
3. Translate the **values** — never change the key names. Optionally add
   `"_label": "Deutsch"` at the top to set the display name.
4. Restart the app (or reopen Settings) and pick the language under
   "Community". Missing keys fall back to English.

Existing pack files are never overwritten — your translations are safe.

## Language packs from GitHub (no app update needed)

Packs in this repository's `langs/` folder are downloaded by every
installed app ("Settings → Update now", or once a day when online lookup
is on) into the user's langs folder:

1. Add `langs/<id>.json` (id: lowercase letters, digits, `-`, e.g. `et`,
   `de`, `ltg`), translated from `src/locales/en.json`, with a `"_label"`
   such as `"Eesti"`.
2. List it in `langs/index.json`:
   `{ "version": 1, "languages": [{ "id": "et", "label": "Eesti" }] }`.
3. Open a Pull Request.

A pack the user made themselves with the same file name is never
overwritten: only files that came from GitHub (`"_source": "github"`) are
updated.

## The contributor way (bundled language)

1. Copy `src/locales/en.json` → `src/locales/de.json`.
2. Translate the **values** — never change the key names.
3. Register the language:
   - `src/lib/i18n.tsx` — import the file, add it to `MESSAGES`, and add
     `{ id: "de", label: "Deutsch" }` to `LANGS`.
4. Run the checks:
   ```sh
   npm run test:locales   # key parity with en.json
   npm test               # all tests
   ```
5. Open a Pull Request on GitHub.

If a key is missing in the new language, the app falls back to English and
logs a `[i18n] missing key` warning to the console — untranslated keys never
break the UI.

## Rules for translators

- Keep placeholders like `{count}` exactly as they are.
- `GREEN` / `YELLOW` / `RED` risk labels stay in English — they are a fixed
  classification vocabulary.
- Keep the tone compact — the UI is a dense desktop tool, not a website.
