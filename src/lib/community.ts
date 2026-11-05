import { communityRulesInfo, getSetting, isTauri, setCommunityRules } from "./api";

/** GitHub repository of the project (also used for "Suggest" links). */
export const REPO_URL = "https://github.com/Jazekss/DataFilesMagic";
/** Raw community rules file - plain download, nothing is ever sent. */
export const RULES_URL =
  "https://raw.githubusercontent.com/Jazekss/DataFilesMagic/main/rules/folders.json";
export const COFFEE_URL = "https://buymeacoffee.com/jazeknom";
export const PROFILE_URL = "https://github.com/Jazekss";
export const WEBSITE_URL = "https://jkdizains.lv";

const DAY = 24 * 60 * 60;

/**
 * Downloads the latest community folder rules from GitHub when online
 * lookup is enabled (or `force`), at most once a day. Returns the number
 * of downloaded rules, or null when nothing was fetched.
 */
export async function syncCommunityRules(force = false): Promise<number | null> {
  if (!isTauri) return null;
  if (!force) {
    const on = await getSetting("onlineLookup");
    if (on === "0" || on === "false") return null;
    const info = await communityRulesInfo();
    const now = Math.floor(Date.now() / 1000);
    if (info && info.downloaded_at && now - info.downloaded_at < DAY) return null;
  }
  const res = await fetch(RULES_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return setCommunityRules(await res.text());
}

/** Last folder names of a path: [name, parent]. Never the full path. */
function nameParent(path: string): [string, string] {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return [parts[parts.length - 1] ?? "", parts[parts.length - 2] ?? ""];
}

/** Web search for an unknown folder (only the folder + parent names). */
export function searchUrl(path: string): string {
  const [name, parent] = nameParent(path);
  const q = `"${name}" folder ${parent} windows which program`;
  return "https://www.google.com/search?q=" + encodeURIComponent(q);
}

/** Web search for an installed program / registry entry. */
export function appSearchUrl(name: string, publisher?: string | null): string {
  const q = `"${name}"${publisher ? " " + publisher : ""} program`;
  return "https://www.google.com/search?q=" + encodeURIComponent(q);
}

/**
 * Pre-filled GitHub issue suggesting a new community rule. Contains only
 * the folder name, its parent folder name and the owner the user chose -
 * no username, no full path.
 */
export function suggestRuleUrl(path: string, owner: string, kind: string): string {
  const [name, parent] = nameParent(path);
  const rule = JSON.stringify(
    { folder: name, parent: parent || undefined, owner, type: kind || "app" },
    null,
    1,
  );
  const title = `Folder rule: ${name} -> ${owner}`;
  const body =
    "New folder identity suggestion (sent from Data&Files Magic).\n\n" +
    "```json\n" +
    rule +
    "\n```\n";
  return (
    `${REPO_URL}/issues/new?labels=folder-rule&title=` +
    encodeURIComponent(title) +
    "&body=" +
    encodeURIComponent(body)
  );
}
