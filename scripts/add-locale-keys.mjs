#!/usr/bin/env node
/**
 * Adds or updates UI strings in every bundled locale at once.
 *
 *   node scripts/add-locale-keys.mjs keys.json
 *
 * keys.json: { "_langs": ["en", "lv", ...], "some.key": ["English", "Latviski", ...] }
 * Values are matched to `_langs` by position. Existing keys are overwritten,
 * new keys are appended at the end of each file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "locales");
const src = JSON.parse(readFileSync(process.argv[2], "utf8"));
const langs = src._langs;
if (!Array.isArray(langs)) throw new Error('keys file needs a "_langs" array');
delete src._langs;

for (const [i, lang] of langs.entries()) {
  const file = join(dir, `${lang}.json`);
  const raw = readFileSync(file, "utf8");
  const crlf = raw.includes("\r\n");
  const data = JSON.parse(raw);
  for (const [key, values] of Object.entries(src)) {
    if (typeof values[i] !== "string") throw new Error(`${key}: no value for ${lang}`);
    data[key] = values[i];
  }
  let out = JSON.stringify(data, null, 2) + "\n";
  if (crlf) out = out.replace(/\n/g, "\r\n");
  writeFileSync(file, out);
  console.log(`${lang}.json: ${Object.keys(src).length} keys`);
}
