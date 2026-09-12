import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getColumnPrefs, resetColumnPrefs, setColumnPref } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { ContextMenu, type CtxItem, type CtxState } from "./ContextMenu";

export interface ColDef<T> {
  id: string;
  title: string;
  width: number;
  minWidth?: number;
  num?: boolean;
  defaultVisible?: boolean;
  /** Important columns that ask for confirmation before hiding. */
  required?: boolean;
  /** Keep this column pinned to the right edge during h-scroll. */
  stickyRight?: boolean;
  render?: (row: T) => React.ReactNode;
  /** Plain-text value used for tooltips and "copy row". */
  value?: (row: T) => string;
}

interface ColState {
  width: number;
  visible: boolean;
  order: number;
}

export function DataTable<T>({
  tableId,
  title,
  columns,
  rows,
  rowKey,
  tooltips = true,
  contextMenu,
  emptyText,
  maxHeight,
  headExtra,
  style,
}: {
  tableId: string;
  title?: string;
  columns: ColDef<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  tooltips?: boolean;
  /** Row context menu; receives the row and the column under the cursor. */
  contextMenu?: (row: T, columnId: string | null) => CtxItem[] | null;
  emptyText?: string;
  maxHeight?: number | string;
  headExtra?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<Record<string, ColState>>({});
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    startX: number;
    startW: number;
  } | null>(null);
  const [reorderSrc, setReorderSrc] = useState<string | null>(null);
  const [reorderTarget, setReorderTarget] = useState<string | null>(null);
  const resizing = useRef(false);

  // Load persisted prefs on mount.
  useEffect(() => {
    let live = true;
    getColumnPrefs(tableId).then((saved) => {
      if (!live) return;
      const map: Record<string, ColState> = {};
      for (const p of saved) {
        map[p.column_id] = {
          width: p.width ?? 0,
          visible: p.visible,
          order: p.order_index,
        };
      }
      setPrefs(map);
    });
    return () => {
      live = false;
    };
  }, [tableId]);

  const persist = useCallback(
    (colId: string, patch: Partial<ColState>) => {
      setPrefs((prev) => {
        const cur = prev[colId] ?? { width: 0, visible: true, order: 0 };
        const next = { ...cur, ...patch };
        setColumnPref({
          table_id: tableId,
          column_id: colId,
          width: next.width || null,
          visible: next.visible,
          order_index: next.order,
        });
        return { ...prev, [colId]: next };
      });
    },
    [tableId],
  );

  const cols = useMemo(() => {
    const resolved = columns.map((c, i) => {
      const p = prefs[c.id];
      return {
        def: c,
        width: p?.width || c.width,
        visible: p ? p.visible : c.defaultVisible !== false,
        order: p?.order ?? i,
      };
    });
    resolved.sort((a, b) => a.order - b.order);
    return resolved;
  }, [columns, prefs]);

  const visibleCols = cols.filter((c) => c.visible);

  // ----- width resize -----
  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const def = columns.find((c) => c.id === drag.id);
      const min = def?.minWidth ?? 48;
      const w = Math.max(min, drag.startW + (e.clientX - drag.startX));
      setPrefs((prev) => ({
        ...prev,
        [drag.id]: {
          width: w,
          visible: prev[drag.id]?.visible ?? true,
          order: prev[drag.id]?.order ?? 0,
        },
      }));
    };
    const up = () => {
      resizing.current = false;
      setPrefs((prev) => {
        const cur = prev[drag.id];
        if (cur) {
          setColumnPref({
            table_id: tableId,
            column_id: drag.id,
            width: cur.width || null,
            visible: cur.visible,
            order_index: cur.order,
          });
        }
        return prev;
      });
      setDrag(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [drag, columns, tableId]);

  // ----- drag-to-reorder -----
  const onHeaderDragStart = useCallback(
    (e: React.DragEvent, id: string) => {
      if (resizing.current) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/x-dfm-col", id);
      setReorderSrc(id);
    },
    [],
  );

  const onHeaderDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      const src = e.dataTransfer.getData("text/x-dfm-col") || reorderSrc;
      setReorderSrc(null);
      setReorderTarget(null);
      if (!src || src === targetId) return;
      const ordered = [...cols];
      const from = ordered.findIndex((c) => c.def.id === src);
      const to = ordered.findIndex((c) => c.def.id === targetId);
      if (from < 0 || to < 0) return;
      const [moved] = ordered.splice(from, 1);
      ordered.splice(to, 0, moved);
      ordered.forEach((c, i) => {
        persist(c.def.id, { order: i });
      });
    },
    [cols, reorderSrc, persist],
  );

  // ----- header context menu -----
  const headerMenu = useCallback(
    (e: React.MouseEvent, colId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const col = cols.find((c) => c.def.id === colId);
      if (!col) return;
      const hide = () => {
        if (col.def.required) {
          if (!window.confirm(t("colmenu.confirmHide", { col: col.def.title })))
            return;
        }
        persist(colId, { visible: false });
      };
      const items: CtxItem[] = [
        {
          label: t("colmenu.hideThis", { col: col.def.title }),
          onClick: hide,
        },
        {
          label: t("colmenu.showColumns"),
          children: cols.map((c) => ({
            label: c.def.title,
            checked: c.visible,
            onClick: () => {
              if (c.visible && c.def.required) {
                if (
                  !window.confirm(
                    t("colmenu.confirmHide", { col: c.def.title }),
                  )
                )
                  return;
              }
              persist(c.def.id, { visible: !c.visible });
            },
          })),
        },
        { separator: true },
        {
          label: t("colmenu.resetWidth"),
          disabled: !prefs[colId]?.width,
          onClick: () => persist(colId, { width: 0 }),
        },
        {
          label: t("colmenu.resetLayout"),
          onClick: () => {
            resetColumnPrefs(tableId).then(() => setPrefs({}));
          },
        },
      ];
      setCtx({ x: e.clientX, y: e.clientY, items });
    },
    [cols, prefs, persist, tableId, t],
  );

  const onRowContext = useCallback(
    (e: React.MouseEvent, row: T, colId: string | null) => {
      if (!contextMenu) return;
      const items = contextMenu(row, colId);
      if (!items || items.length === 0) return;
      e.preventDefault();
      setCtx({ x: e.clientX, y: e.clientY, items });
    },
    [contextMenu],
  );

  return (
    <div className="panel" style={{ minHeight: 0, ...style }}>
      <div className="panel-head" style={{ position: "relative" }}>
        {title && <span>{title}</span>}
        <span className="muted" style={{ fontWeight: 400 }}>
          {t("common.items", { count: rows.length })}
        </span>
        {headExtra}
        <span className="spacer" />
      </div>
      <div
        className="table-wrap"
        style={maxHeight ? { maxHeight } : undefined}
      >
        <table className="dtable">
          <colgroup>
            {visibleCols.map((c) => (
              <col key={c.def.id} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {visibleCols.map((c, i) => {
                const isSticky = c.def.stickyRight && i === visibleCols.length - 1;
                return (
                  <th
                    key={c.def.id}
                    className={
                      (c.def.num ? "num " : "") +
                      (isSticky ? "sticky-right " : "") +
                      (reorderTarget === c.def.id ? "drop-target" : "")
                    }
                    draggable
                    onDragStart={(e) => onHeaderDragStart(e, c.def.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (reorderSrc && reorderSrc !== c.def.id)
                        setReorderTarget(c.def.id);
                    }}
                    onDragLeave={() =>
                      setReorderTarget((cur) =>
                        cur === c.def.id ? null : cur,
                      )
                    }
                    onDrop={(e) => onHeaderDrop(e, c.def.id)}
                    onDragEnd={() => {
                      setReorderSrc(null);
                      setReorderTarget(null);
                    }}
                    onContextMenu={(e) => headerMenu(e, c.def.id)}
                  >
                    <span className="th-label">{c.def.title}</span>
                    <span
                      className={
                        "col-resizer" + (drag?.id === c.def.id ? " active" : "")
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        resizing.current = true;
                        setDrag({
                          id: c.def.id,
                          startX: e.clientX,
                          startW: c.width,
                        });
                      }}
                      onDragStart={(e) => e.preventDefault()}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={visibleCols.length}>
                  <div className="empty-state">{emptyText ?? t("table.empty")}</div>
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={rowKey(row)}
                onContextMenu={(e) => onRowContext(e, row, null)}
              >
                {visibleCols.map((c, i) => {
                  const text = c.def.value ? c.def.value(row) : undefined;
                  const isSticky =
                    c.def.stickyRight && i === visibleCols.length - 1;
                  return (
                    <td
                      key={c.def.id}
                      className={
                        (c.def.num ? "num " : "") + (isSticky ? "sticky-right" : "")
                      }
                      title={tooltips && text ? text : undefined}
                      onContextMenu={(e) => {
                        e.stopPropagation();
                        onRowContext(e, row, c.def.id);
                      }}
                    >
                      {c.def.render ? c.def.render(row) : text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ContextMenu state={ctx} onClose={() => setCtx(null)} />
    </div>
  );
}
