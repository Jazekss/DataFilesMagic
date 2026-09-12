import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getColumnPrefs, setColumnPref } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { ContextMenu, type CtxItem, type CtxState } from "./ContextMenu";

export interface ColDef<T> {
  id: string;
  title: string;
  width: number;
  minWidth?: number;
  num?: boolean;
  defaultVisible?: boolean;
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
  contextMenu?: (row: T) => CtxItem[] | null;
  emptyText?: string;
  maxHeight?: number | string;
  headExtra?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<Record<string, ColState>>({});
  const [colsOpen, setColsOpen] = useState(false);
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [drag, setDrag] = useState<{ id: string; startX: number; startW: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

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

  // Resolve effective column list: defaults overridden by saved prefs,
  // ordered by order_index when all columns have saved orders.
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

  // Column resize via mouse drag.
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

  const onRowContext = useCallback(
    (e: React.MouseEvent, row: T) => {
      if (!contextMenu) return;
      const items = contextMenu(row);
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
        <button className="btn" onClick={() => setColsOpen((v) => !v)}>
          {t("table.columns")}
        </button>
        {colsOpen && (
          <div className="cols-menu" data-testid="cols-menu">
            {cols.map((c) => (
              <label key={c.def.id} className="check">
                <input
                  type="checkbox"
                  checked={c.visible}
                  onChange={(e) => persist(c.def.id, { visible: e.target.checked })}
                />
                <span>{c.def.title}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <div
        className="table-wrap"
        ref={wrapRef}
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
              {visibleCols.map((c) => (
                <th key={c.def.id} className={c.def.num ? "num" : ""}>
                  {c.def.title}
                  <span
                    className={"col-resizer" + (drag?.id === c.def.id ? " active" : "")}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setDrag({ id: c.def.id, startX: e.clientX, startW: c.width });
                    }}
                  />
                </th>
              ))}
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
              <tr key={rowKey(row)} onContextMenu={(e) => onRowContext(e, row)}>
                {visibleCols.map((c) => {
                  const text = c.def.value
                    ? c.def.value(row)
                    : undefined;
                  return (
                    <td
                      key={c.def.id}
                      className={c.def.num ? "num" : ""}
                      title={tooltips && text ? text : undefined}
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
