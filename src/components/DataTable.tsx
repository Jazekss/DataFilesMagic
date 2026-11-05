import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getColumnPrefs,
  getSetting,
  resetColumnPrefs,
  setColumnPref,
  setSetting,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { ContextMenu, type CtxItem, type CtxState } from "./ContextMenu";
import { Tabs, type TabDef } from "./Tabs";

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
  /** Raw value used for sorting (bytes, timestamps). Falls back to value(). */
  sortValue?: (row: T) => number | string;
}

interface ColState {
  width: number;
  visible: boolean;
  order: number;
}

export interface DataTableProps<T> {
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
  /** Centered in the header bar (e.g. a search box). */
  headCenter?: React.ReactNode;
  style?: React.CSSProperties;
  expandable?: boolean;
  tabs?: TabDef[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
  /** Small inline note shown under the tab row (not a big banner). */
  info?: React.ReactNode;
  /** Double-click on a row (details dialog). */
  onRowDblClick?: (row: T) => void;
  /** Extra row css class, e.g. "is-new" for entries first seen now. */
  rowClassName?: (row: T) => string | undefined;
  /**
   * Tree mode: returns the rowKey of the row's parent (or null). Rows whose
   * parent is in `rows` are nested under it - collapsed by default, with a
   * toggle arrow in the first column. Sorting applies within each level.
   */
  treeParent?: (row: T) => string | null;
  /**
   * Multi-select: click selects a row, Ctrl+click toggles, Shift+click
   * selects a range. Right-click on an unselected row selects only it.
   */
  selection?: Set<string>;
  onSelectionChange?: (keys: Set<string>) => void;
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
  headCenter,
  style,
  expandable = true,
  tabs,
  activeTab,
  onTabChange,
  info,
  onRowDblClick,
  rowClassName,
  treeParent,
  selection,
  onSelectionChange,
}: DataTableProps<T>) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<Record<string, ColState>>({});
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [drag, setDrag] = useState<{
    id: string;
    startX: number;
    startW: number;
  } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapW, setWrapW] = useState(0);
  // Virtualized rows: only the visible slice is rendered into the DOM so
  // reports with 10k+ folders stay fast (scroll, resize, re-render).
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(0);
  const [rowH, setRowH] = useState(26);
  const [reorderSrc, setReorderSrc] = useState<string | null>(null);
  const [dropSide, setDropSide] = useState<{
    id: string;
    side: "left" | "right";
  } | null>(null);
  const [sort, setSort] = useState<{ col: string; dir: "asc" | "desc" } | null>(
    null,
  );
  const anchor = useRef<string | null>(null);

  // Persisted sort state per table id.
  useEffect(() => {
    getSetting(`sort.${tableId}`).then((v) => {
      try {
        setSort(v ? JSON.parse(v) : null);
      } catch {
        setSort(null);
      }
    });
  }, [tableId]);

  const cycleSort = useCallback(
    (colId: string) => {
      setSort((cur) => {
        const next =
          cur?.col !== colId
            ? { col: colId, dir: "asc" as const }
            : cur.dir === "asc"
              ? { col: colId, dir: "desc" as const }
              : null;
        setSetting(`sort.${tableId}`, next ? JSON.stringify(next) : "");
        return next;
      });
    },
    [tableId],
  );

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.id === sort.col);
    if (!col) return rows;
    const sv =
      col.sortValue ?? ((r: T) => (col.value ? col.value(r) : ""));
    const mult = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = sv(a);
      const vb = sv(b);
      if (typeof va === "number" && typeof vb === "number")
        return (va - vb) * mult;
      return String(va).localeCompare(String(vb)) * mult;
    });
  }, [rows, sort, columns]);

  // Tree mode: flatten top-level rows + children of expanded nodes.
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const tree = useMemo(() => {
    if (!treeParent) return null;
    const keys = new Set(sortedRows.map(rowKey));
    const kids = new Map<string, T[]>();
    const top: T[] = [];
    for (const r of sortedRows) {
      const p = treeParent(r);
      if (p && p !== rowKey(r) && keys.has(p)) {
        const l = kids.get(p);
        if (l) l.push(r);
        else kids.set(p, [r]);
      } else top.push(r);
    }
    const out: { row: T; depth: number; nKids: number }[] = [];
    const walk = (list: T[], depth: number) => {
      for (const r of list) {
        const k = rowKey(r);
        const ch = kids.get(k) ?? [];
        out.push({ row: r, depth, nKids: ch.length });
        if (ch.length && openKeys.has(k)) walk(ch, depth + 1);
      }
    };
    walk(top, 0);
    return out;
  }, [treeParent, sortedRows, rowKey, openKeys]);
  const toggleOpen = (k: string) =>
    setOpenKeys((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const viewRows: T[] = tree ? tree.map((x) => x.row) : sortedRows;
  const treeInfo = new Map(
    (tree ?? []).map((x) => [rowKey(x.row), x] as const),
  );
  // No expandable row in view: no toggle placeholder (it only pushed
  // every name to the right).
  const anyKids = (tree ?? []).some((x) => x.nKids > 0);
  // Checkboxes appear once something is selected (click a row).
  const showChecks =
    !!onSelectionChange && (selection?.size ?? 0) > 0 && viewRows.some((r) => selection!.has(rowKey(r)));
  const toggleKey = (k: string) => {
    if (!onSelectionChange) return;
    const next = new Set(selection ?? []);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    anchor.current = k;
    onSelectionChange(next);
  };

  // Track the scroll container's size so the table can exactly fill it
  // (a spacer column absorbs the remainder - resizing one column never
  // redistributes space into the others, like Windows Explorer). Also
  // resolves the real row height (density-dependent) for virtualization.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      setWrapW(el.clientWidth);
      setViewH(el.clientHeight);
      const h = parseFloat(
        getComputedStyle(el).getPropertyValue("--row-h"),
      );
      if (h > 0) setRowH(h);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // Density switches flip --row-h on :root without resizing the table.
    const mo = new MutationObserver(measure);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-density"],
    });
    measure();
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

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
        // A column without a saved pref keeps its current place - order 0
        // would move it to the front (it "jumped" left when resized).
        const at = columns.findIndex((c) => c.id === colId);
        const cur = prev[colId] ?? { width: 0, visible: true, order: at < 0 ? 0 : at };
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
    [tableId, columns],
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
  const sumW = visibleCols.reduce((s, c) => s + c.width, 0);
  const spacerW = Math.max(0, wrapW - sumW);
  // Spacer sits before a right-pinned column so that column stays last.
  const lastSticky =
    visibleCols.length > 0 && visibleCols[visibleCols.length - 1].def.stickyRight;
  const spacerBeforeIndex = lastSticky
    ? visibleCols.length - 1
    : visibleCols.length;
  const tableW = wrapW > 0 ? Math.max(sumW, wrapW) : sumW;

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
          order: prev[drag.id]?.order ?? Math.max(0, columns.findIndex((c) => c.id === drag.id)),
        },
      }));
    };
    const up = () => {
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
      if (drag) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/x-dfm-col", id);
      e.dataTransfer.dropEffect = "move";
      setReorderSrc(id);
    },
    [drag],
  );

  const onHeaderDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      const src = e.dataTransfer.getData("text/x-dfm-col") || reorderSrc;
      const side = dropSide?.id === targetId ? dropSide.side : "left";
      setReorderSrc(null);
      setDropSide(null);
      if (!src || src === targetId) return;
      const ordered = [...cols];
      const from = ordered.findIndex((c) => c.def.id === src);
      let to = ordered.findIndex((c) => c.def.id === targetId);
      if (from < 0 || to < 0) return;
      if (side === "right") to += 1;
      const [moved] = ordered.splice(from, 1);
      if (from < to) to -= 1;
      ordered.splice(to, 0, moved);
      ordered.forEach((c, i) => persist(c.def.id, { order: i }));
    },
    [cols, reorderSrc, dropSide, persist],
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

  const onRowClick = (e: React.MouseEvent, row: T) => {
    if (!onSelectionChange) return;
    const k = rowKey(row);
    const cur = selection ?? new Set<string>();
    if (e.shiftKey && anchor.current) {
      const keys = viewRows.map(rowKey);
      const a = keys.indexOf(anchor.current);
      const b = keys.indexOf(k);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const next = new Set(e.ctrlKey || e.metaKey ? cur : []);
        for (let i = lo; i <= hi; i++) next.add(keys[i]);
        onSelectionChange(next);
        return;
      }
    }
    anchor.current = k;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(cur);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      onSelectionChange(next);
    } else {
      onSelectionChange(cur.size === 1 && cur.has(k) ? new Set() : new Set([k]));
    }
  };

  const onRowContext = useCallback(
    (e: React.MouseEvent, row: T, colId: string | null) => {
      if (!contextMenu) return;
      if (onSelectionChange && !(selection?.has(rowKey(row)))) {
        onSelectionChange(new Set([rowKey(row)]));
      }
      const items = contextMenu(row, colId);
      if (!items || items.length === 0) return;
      e.preventDefault();
      setCtx({ x: e.clientX, y: e.clientY, items });
    },
    [contextMenu, onSelectionChange, selection, rowKey],
  );

  const spacerCol = (
    <col key="__spacer" style={{ width: spacerW }} />
  );
  const spacerTh = <th key="__spacer" className="spacer-th" />;
  const spacerTd = <td key="__spacer" className="spacer-td" />;

  // Visible row window: pad rows keep the scrollbar at the true height.
  const OVERSCAN = 8;
  const rowCount = viewRows.length;
  const startIdx = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
  const endIdx = Math.min(
    rowCount,
    Math.ceil((scrollTop + viewH) / rowH) + OVERSCAN,
  );
  const topPad = startIdx * rowH;
  const botPad = Math.max(0, (rowCount - endIdx) * rowH);
  const slice = viewRows.slice(startIdx, endIdx);
  const padTd = (h: number) => (
    <tr aria-hidden="true">
      <td
        colSpan={visibleCols.length + 1}
        style={{ height: h, padding: 0, borderBottom: "none" }}
      />
    </tr>
  );

  return (
    <div
      className={"panel" + (expanded ? " expanded" : "")}
      style={{ minHeight: 0, ...style }}
    >
      <div className="panel-head" style={{ position: "relative" }}>
        {title && <span>{title}</span>}
        <span className="muted" style={{ fontWeight: 400 }}>
          {t("common.items", { count: sortedRows.length })}
        </span>
        {headExtra}
        <span className="spacer" />
        {headCenter}
        {headCenter && <span className="spacer" />}
        {expandable && (
          <button
            className="btn"
            title={expanded ? t("table.collapse") : t("table.expand")}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "⤡" : "⤢"}
          </button>
        )}
      </div>
      {tabs && tabs.length > 0 && activeTab != null && onTabChange && (
        <Tabs tabs={tabs} active={activeTab} onChange={onTabChange} />
      )}
      {info && <div className="info-line">{info}</div>}
      <div
        ref={wrapRef}
        className="table-wrap"
        style={maxHeight && !expanded ? { maxHeight } : undefined}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <table
          className="dtable"
          data-ctx={contextMenu ? "1" : undefined}
          style={{ width: tableW }}
        >
          <colgroup>
            {visibleCols.flatMap((c, i) =>
              i === spacerBeforeIndex && spacerW > 0
                ? [spacerCol, <col key={c.def.id} style={{ width: c.width }} />]
                : [<col key={c.def.id} style={{ width: c.width }} />],
            )}
            {spacerBeforeIndex === visibleCols.length && spacerW > 0 && spacerCol}
          </colgroup>
          <thead>
            <tr>
              {visibleCols.flatMap((c, i) => {
                const th = (
                  <th
                    key={c.def.id}
                    className={
                      (c.def.num ? "num " : "") +
                      (i === visibleCols.length - 1 && c.def.stickyRight
                        ? "sticky-right "
                        : "") +
                      (sort?.col === c.def.id ? "sorted" : "") +
                      (dropSide?.id === c.def.id ? `drop-${dropSide.side}` : "")
                    }
                    draggable
                    onDragStart={(e) => {
                      if ((e.target as HTMLElement).closest(".col-resizer")) {
                        e.preventDefault();
                        return;
                      }
                      onHeaderDragStart(e, c.def.id);
                    }}
                    onDragOver={(e) => {
                      if (!reorderSrc || reorderSrc === c.def.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      const rect = (
                        e.currentTarget as HTMLElement
                      ).getBoundingClientRect();
                      const side =
                        e.clientX > rect.left + rect.width / 2
                          ? "right"
                          : "left";
                      setDropSide({ id: c.def.id, side });
                    }}
                    onDragLeave={() =>
                      setDropSide((cur) =>
                        cur?.id === c.def.id ? null : cur,
                      )
                    }
                    onDrop={(e) => onHeaderDrop(e, c.def.id)}
                    onDragEnd={() => {
                      setReorderSrc(null);
                      setDropSide(null);
                    }}
                    onContextMenu={(e) => headerMenu(e, c.def.id)}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest(".col-resizer"))
                        return;
                      cycleSort(c.def.id);
                    }}
                  >
                    <span className="th-label">
                      {c.def.title}
                      {sort?.col === c.def.id && (
                        <span className="sort-arrow">
                          {sort.dir === "asc" ? " ↑" : " ↓"}
                        </span>
                      )}
                    </span>
                    <span
                      className={
                        "col-resizer" +
                        (drag?.id === c.def.id ? " active" : "")
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDrag({
                          id: c.def.id,
                          startX: e.clientX,
                          startW: c.width,
                        });
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </th>
                );
                return i === spacerBeforeIndex && spacerW > 0
                  ? [spacerTh, th]
                  : [th];
              })}
              {spacerBeforeIndex === visibleCols.length && spacerW > 0 && spacerTh}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={visibleCols.length + 1}>
                  <div className="empty-state">
                    {emptyText ?? t("table.empty")}
                  </div>
                </td>
              </tr>
            )}
            {topPad > 0 && padTd(topPad)}
            {slice.map((row) => (
              <tr
                key={rowKey(row)}
                className={
                  [rowClassName?.(row), selection?.has(rowKey(row)) ? "is-selected" : ""]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                onClick={onSelectionChange ? (e) => onRowClick(e, row) : undefined}
                onContextMenu={(e) => onRowContext(e, row, null)}
                onDoubleClick={
                  onRowDblClick ? () => onRowDblClick(row) : undefined
                }
              >
                {visibleCols.flatMap((c, i) => {
                  const text = c.def.value ? c.def.value(row) : undefined;
                  const td = (
                    <td
                      key={c.def.id}
                      className={
                        (c.def.num ? "num " : "") +
                        (i === visibleCols.length - 1 && c.def.stickyRight
                          ? "sticky-right"
                          : "")
                      }
                      title={tooltips && text ? text : undefined}
                      onContextMenu={(e) => {
                        e.stopPropagation();
                        onRowContext(e, row, c.def.id);
                      }}
                    >
                      {i === 0 && showChecks && (
                        <input
                          type="checkbox"
                          className="row-check"
                          checked={selection?.has(rowKey(row)) ?? false}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onChange={() => toggleKey(rowKey(row))}
                        />
                      )}
                      {i === 0 && tree && (() => {
                        const ti = treeInfo.get(rowKey(row));
                        if (!ti || (!anyKids && ti.depth === 0)) return null;
                        return (
                          <span
                            className="tree-ind"
                            style={{ paddingLeft: ti.depth * 14 }}
                          >
                            {ti.nKids > 0 ? (
                              <button
                                className="tree-tog"
                                title={String(ti.nKids)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleOpen(rowKey(row));
                                }}
                                onDoubleClick={(e) => e.stopPropagation()}
                              >
                                {openKeys.has(rowKey(row)) ? "▾" : "▸"}
                              </button>
                            ) : (
                              <span className="tree-tog-sp" />
                            )}
                          </span>
                        );
                      })()}
                      {c.def.render ? c.def.render(row) : text}
                      {i === 0 && tree && (treeInfo.get(rowKey(row))?.nKids ?? 0) > 0 && (
                        <span className="tree-count">
                          {treeInfo.get(rowKey(row))!.nKids}
                        </span>
                      )}
                    </td>
                  );
                  return i === spacerBeforeIndex && spacerW > 0
                    ? [spacerTd, td]
                    : [td];
                })}
                {spacerBeforeIndex === visibleCols.length &&
                  spacerW > 0 &&
                  spacerTd}
              </tr>
            ))}
            {botPad > 0 && padTd(botPad)}
          </tbody>
        </table>
      </div>
      <ContextMenu state={ctx} onClose={() => setCtx(null)} />
    </div>
  );
}
