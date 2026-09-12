#!/usr/bin/env node
/**
 * Validates that every locale file contains exactly the same keys as en.json.
 * Fails (exit 1) when a key is missing or extra.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "locales");
const base = JSON.parse(readFileSync(join(dir, "en.json"), "utf8"));
const baseKeys = Object.keys(base).sort();

let failed = false;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "en.json")) {
  const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const keys = Object.keys(data).sort();
  const missing = baseKeys.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !baseKeys.includes(k));
  if (missing.length || extra.length) {
    failed = true;
    console.error(`\n${file}:`);
    for (const k of missing) console.error(`  missing: ${k}`);
    for (const k of extra) console.error(`  extra:   ${k}`);
  } else {
    console.log(`${file}: OK (${keys.length} keys)`);
  }
}
if (failed) {
  console.error("\nLocale validation failed.");
  process.exit(1);
}
console.log("All locales match en.json.");
