import { DataTable, type DataTableProps } from "./DataTable";

/**
 * Unified table section used by every page: thin-bordered panel with a
 * compact header, optional underline tabs, an optional inline info line and
 * a DataTable that fills the rest. All column layout state persists per
 * `tableId`. See `components/DataTable.tsx` for the prop contract.
 */
export function TableShell<T>(props: DataTableProps<T>) {
  return <DataTable {...props} />;
}
