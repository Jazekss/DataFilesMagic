# Adding a translation

The UI is fully localized. Current languages: English, Latvian, Russian.

To add one (example: German):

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
5. Open a Pull Request.

If a key is missing in the new language, the app falls back to English and
logs a `[i18n] missing key` warning to the console — untranslated keys never
break the UI.

## Rules for translators

- Keep placeholders like `{count}` exactly as they are.
- `GREEN` / `YELLOW` / `RED` risk labels stay in English — they are a fixed
  classification vocabulary.
- Keep the tone compact — the UI is a dense desktop tool, not a website.
