import { useState } from "react";
import type { CtxItem } from "../components/ContextMenu";
import { setIgnored } from "./api";
import { copyText } from "./columns";
import type { TFunction } from "./types";

/**
 * Multi-select for a path table: click selects a row (checkboxes appear),
 * Ctrl/Shift+click adds rows. Right-click on a selected group shows the
 * actions that work for all of them; otherwise the normal row menu.
 */
export function useBulk<T extends { path: string }>(
  t: TFunction,
  menu: ((row: T, col: string | null) => CtxItem[] | null) | undefined,
  opts?: { ignore?: boolean; onChanged?: () => void },
) {
  const [sel, setSel] = useState<Set<string>>(new Set());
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
