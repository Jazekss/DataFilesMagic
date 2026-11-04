/**
 * Hides folders that belong to an already-listed parent folder of the same
 * owner (e.g. every subfolder of `AppData\Roaming\Code` when `Code` itself
 * is listed as VS Code). Unowned subfolders inside an owned folder are
 * hidden too - they belong to that app. A subfolder with a DIFFERENT owner
 * stays visible (vendor folders like `LocalLow\WPT\<game>`).
 *
 * Folder sizes are recursive, so the parent row already includes
 * everything that gets hidden.
 */
export interface Collapsible {
  path: string;
  owner_app?: string | null;
}

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();

export function collapseOwned<T extends Collapsible>(rows: T[]): { rows: T[]; hidden: number } {
  const owners = new Map<string, string>();
  for (const r of rows) owners.set(norm(r.path), (r.owner_app ?? "").toLowerCase());
  const out: T[] = [];
  for (const r of rows) {
    const p = norm(r.path);
    const own = (r.owner_app ?? "").toLowerCase();
    let hide = false;
    // Walk up to the nearest listed ancestor.
    let i = p.lastIndexOf("\\");
    while (i > 2) {
      const anc = p.slice(0, i);
      const ancOwner = owners.get(anc);
      if (ancOwner !== undefined) {
        if (ancOwner && (!own || ancOwner === own)) hide = true;
        if (ancOwner) break; // nearest owned ancestor decides
      }
      i = anc.lastIndexOf("\\");
    }
    if (!hide) out.push(r);
  }
  return { rows: out, hidden: rows.length - out.length };
}
