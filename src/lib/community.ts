import {
  communityRulesInfo,
  getSetting,
  isTauri,
  saveCommunityLanguage,
  setCommunityPublishers,
  setCommunityRules,
} from "./api";

/** GitHub repository of the project (also used for "Suggest" links). */
export const REPO_URL = "https://github.com/Jazekss/DataFilesMagic";
/** Raw community rules file - plain download, nothing is ever sent. */
export const RULES_URL =
  "https://raw.githubusercontent.com/Jazekss/DataFilesMagic/main/rules/folders.json";
/** Raw base of the repository's default branch. */
const RAW = "https://raw.githubusercontent.com/Jazekss/DataFilesMagic/main";
/** Community publisher list: `Name = alias, alias` per line. */
export const PUBLISHERS_URL = `${RAW}/rules/publishers.txt`;
/** Language packs: index + one `<id>.json` per language. */
export const LANGS_URL = `${RAW}/langs`;
/** Published releases, pre-releases included (`releases/latest` hides those). */
const RELEASE_API = "https://api.github.com/repos/Jazekss/DataFilesMagic/releases?per_page=30";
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

export interface SyncResult {
  rules: number;
  publishers: number | null;
  languages: number | null;
}

/**
 * "Update now": folder rules, the publisher list and language packs.
 * Rules are required (an error is shown); publishers and languages are
 * optional - a missing file just counts as null.
 */
export async function syncCommunity(): Promise<SyncResult> {
  const rules = (await syncCommunityRules(true)) ?? 0;
  let publishers: number | null = null;
  try {
    const r = await fetch(PUBLISHERS_URL, { cache: "no-store" });
    if (r.ok) publishers = await setCommunityPublishers(await r.text());
  } catch {
    /* optional */
  }
  let languages: number | null = null;
  try {
    const r = await fetch(`${LANGS_URL}/index.json`, { cache: "no-store" });
    if (r.ok) {
      const idx = (await r.json()) as { languages?: { id: string }[] };
      languages = 0;
      for (const l of idx.languages ?? []) {
        const f = await fetch(`${LANGS_URL}/${encodeURIComponent(l.id)}.json`, { cache: "no-store" });
        if (f.ok && (await saveCommunityLanguage(l.id, await f.text()).catch(() => false))) languages++;
      }
    }
  } catch {
    /* optional */
  }
  return { rules, publishers, languages };
}

export interface UpdateInfo {
  version: string;
  /** Release page. */
  url: string;
  /** Installer download address, its "sha256:..." digest and size. */
  asset: string;
  digest: string;
  size: number;
}

/**
 * Semantic-version compare: "0.10.1" > "0.9.3", "1.0.0" > "1.0.0-beta" >
 * "1.0.0-alpha.2" > "1.0.0-alpha". A leading "v" is ignored.
 */
export function isNewer(latest: string, current: string): boolean {
  const split = (v: string) => {
    const s = v.trim().replace(/^v/i, "").split("+")[0];
    const dash = s.indexOf("-");
    const core = (dash < 0 ? s : s.slice(0, dash)).split(".").map((x) => parseInt(x, 10) || 0);
    const pre = dash < 0 ? [] : s.slice(dash + 1).split(".");
    return { core, pre };
  };
  const a = split(latest);
  const b = split(current);
  for (let i = 0; i < Math.max(a.core.length, b.core.length, 3); i++) {
    const x = a.core[i] ?? 0;
    const y = b.core[i] ?? 0;
    if (x !== y) return x > y;
  }
  // Same core: a final release beats any pre-release of it.
  if (!a.pre.length || !b.pre.length) return !a.pre.length && b.pre.length > 0;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return false; // "alpha" < "alpha.1"
    if (y === undefined) return true;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) > Number(y);
    if (nx !== ny) return !nx; // numeric identifiers sort lower
    return x > y; // alpha < beta < rc
  }
  return false;
}

interface GhRelease {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  assets?: { name: string; browser_download_url: string; digest?: string | null; size?: number }[];
}

/** The highest version that has a Windows installer - never just the next one. */
export function pickLatest(list: GhRelease[]): UpdateInfo | null {
  let best: UpdateInfo | null = null;
  for (const r of list) {
    const a = r.assets?.find((x) => /setup.*\.exe$/i.test(x.name));
    if (r.draft || !r.tag_name || !a) continue;
    const version = r.tag_name.replace(/^v/i, "");
    if (best && !isNewer(version, best.version)) continue;
    best = {
      version,
      url: r.html_url ?? `${REPO_URL}/releases`,
      asset: a.browser_download_url,
      digest: a.digest ?? "",
      size: a.size ?? 0,
    };
  }
  return best;
}

/** Newest published release; throws when GitHub cannot be reached. */
export async function fetchLatestRelease(): Promise<UpdateInfo | null> {
  const r = await fetch(RELEASE_API, { cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return pickLatest((await r.json()) as GhRelease[]);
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
