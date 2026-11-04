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

/**
 * Tree view for scan results. Every row nests under its nearest listed
 * ancestor; siblings (2+) whose common parent folder is NOT listed get a
 * synthesized group row (e.g. `ProgramData\NVIDIA Corporation` holding
 * Nsight, Drs, ShadowPlay...). Scan roots / structural folders (drive
 * roots, AppData\Local, user profile...) are never synthesized.
 */
export interface TreeRow extends Collapsible {
  name: string;
  parent_path: string;
  size_bytes: number;
  is_container?: boolean;
}

export function buildFolderTree<T extends TreeRow>(
  rows: T[],
  isStructural: (path: string) => boolean,
  makeGroup: (path: string, children: T[]) => T,
): { rows: T[]; parentOf: (row: T) => string | null } {
  const byPath = new Map<string, T>();
  for (const r of rows) byPath.set(norm(r.path), r);
  // Synthesize missing vendor parents.
  const orphansByParent = new Map<string, T[]>();
  for (const r of rows) {
    const parent = norm(r.parent_path || r.path.slice(0, r.path.lastIndexOf("\\")));
    if (!parent || byPath.has(parent) || isStructural(parent)) continue;
    // Only when no listed ancestor already holds it.
    let anc = parent;
    let held = false;
    while (anc.lastIndexOf("\\") > 2) {
      anc = anc.slice(0, anc.lastIndexOf("\\"));
      if (byPath.has(anc)) {
        held = true;
        break;
      }
    }
    if (held) continue;
    const l = orphansByParent.get(parent);
    if (l) l.push(r);
    else orphansByParent.set(parent, [r]);
  }
  const all = [...rows];
  for (const [parent, kids] of orphansByParent) {
    if (kids.length < 2) continue;
    const orig = kids[0].parent_path || parent;
    const g = makeGroup(orig.replace(/[\\/]+$/, ""), kids);
    all.push(g);
    byPath.set(parent, g);
  }
  const parentOf = (r: T): string | null => {
    let p = norm(r.path);
    while (p.lastIndexOf("\\") > 2) {
      p = p.slice(0, p.lastIndexOf("\\"));
      const hit = byPath.get(p);
      if (hit) return hit.path;
    }
    return null;
  };
  return { rows: all, parentOf };
}
