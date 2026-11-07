import { useEffect, useState } from "react";
import type { CtxItem } from "../components/ContextMenu";
import { setIgnored } from "./api";
import { copyText } from "./columns";
import type { TFunction } from "./types";

/**
 * Selections that outlive the page: switching to another page (e.g. the
 * File Manager to prepare a target folder) and back keeps the rows
 * selected. Lives for the app run, keyed by table id.
 */
const store = new Map<string, Set<string>>();
const EVENT = "dfm:selection";

function saveSelection(id: string, sel: Set<string>) {
  if (sel.size) store.set(id, new Set(sel));
  else store.delete(id);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
}

/** Every remembered selection except the one of `exceptId`. */
export function selectionsElsewhere(exceptId?: string): { id: string; paths: string[] }[] {
  return [...store.entries()]
    .filter(([id]) => id !== exceptId)
    .map(([id, s]) => ({ id, paths: [...s] }));
}

/** Re-renders when any remembered selection changes. */
export function useSelectionsElsewhere(exceptId?: string) {
  const [list, setList] = useState(() => selectionsElsewhere(exceptId));
  useEffect(() => {
    const h = () => setList(selectionsElsewhere(exceptId));
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, [exceptId]);
  return list;
}

export function clearSelection(id: string) {
  saveSelection(id, new Set());
}

/** A Set<string> selection kept across page switches (see `store`). */
export function useRememberedSelection(id: string): [Set<string>, (s: Set<string>) => void] {
  const [sel, setSelState] = useState<Set<string>>(() => new Set(store.get(id) ?? []));
  useEffect(() => {
    const h = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setSelState(new Set(store.get(id) ?? []));
    };
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, [id]);
  return [
    sel,
    (next: Set<string>) => {
      setSelState(next);
      saveSelection(id, next);
    },
  ];
}

/**
 * Multi-select for a path table: click selects a row, Ctrl/Shift+click
 * adds rows. Right-click on a selected group shows the actions that work
 * for all of them; otherwise the normal row menu. With `id`, the selection
 * is remembered when the page is left.
 */
export function useBulk<T extends { path: string }>(
  t: TFunction,
  menu: ((row: T, col: string | null) => CtxItem[] | null) | undefined,
  opts?: { ignore?: boolean; onChanged?: () => void; id?: string },
) {
  const id = opts?.id;
  const [sel, setSelState] = useState<Set<string>>(() => new Set(id ? store.get(id) ?? [] : []));
  const setSel = (next: Set<string>) => {
    setSelState(next);
    if (id) saveSelection(id, next);
  };
  // Another page (e.g. the File Manager's "Selected elsewhere" list) may
  // clear this selection while the page is open.
  useEffect(() => {
    if (!id) return;
    const h = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setSelState(new Set(store.get(id) ?? []));
    };
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, [id]);
  const clear = () => setSel(new Set());
  const contextMenu = (row: T, col: string | null): CtxItem[] | null => {
    if (sel.size > 1 && sel.has(row.path)) {
      const paths = [...sel];
      const items: CtxItem[] = [
        { label: t("unknown.bulkTitle", { n: paths.length }), disabled: true, onClick: () => {} },
        { separator: true },
        { label: t("bulk.copyPaths"), onClick: () => copyText(paths.join("\n")) },
      ];
      if (opts?.ignore) {
        items.push({
          label: t("ctx.markIgnored"),
          onClick: () =>
            void Promise.all(paths.map((p) => setIgnored(p, true))).then(() => {
              clear();
              opts.onChanged?.();
            }),
        });
      }
      items.push({ separator: true }, { label: t("unknown.bulkClear"), onClick: clear });
      return items;
    }
    return menu ? menu(row, col) : null;
  };
  return { selection: sel, onSelectionChange: setSel, contextMenu, clear };
}
