import type { ColDef } from "../components/DataTable";
import type { CtxItem } from "../components/ContextMenu";
import type { FileEntry, FolderEntry, InstalledApp } from "../types";
import {
  fmtBytes,
  fmtDate,
  isTauri,
  openPath,
  parentOf,
  setIgnored,
  setUserLabel,
} from "./api";
import { RiskBadge } from "../components/RiskBadge";
import type { TFunction } from "./types";

export function copyText(text: string) {
  try {
    navigator.clipboard?.writeText(text);
  } catch {
    /* clipboard unavailable */
  }
}

function rowText<T>(cols: ColDef<T>[], row: T): string {
  return cols.map((c) => (c.value ? c.value(row) : "")).join("\t");
}

/** Standard right-click menu for rows that represent a filesystem path. */
export function pathContextMenu<T extends { path: string; name: string; is_ignored?: boolean; exists?: boolean }>(
  t: TFunction,
  cols: ColDef<T>[],
  opts?: {
    labels?: boolean;
    placeholders?: boolean;
    onChanged?: () => void;
  },
): (row: T, columnId: string | null) => CtxItem[] {
  return (row, columnId) => {
    const clickedCol = columnId
      ? cols.find((c) => c.id === columnId)
      : undefined;
    const cellValue = clickedCol?.value ? clickedCol.value(row) : null;
    const onPath = columnId === "path";

    const items: CtxItem[] = [];

    if (cellValue && !onPath) {
      items.push({
        label: t("ctx.copyCell"),
        onClick: () => copyText(cellValue),
      });
    }
    items.push({ label: t("ctx.copyName"), onClick: () => copyText(row.name) });
    items.push({
      label: t("ctx.copyPath"),
      onClick: () => copyText(row.path),
    });
    if (onPath || columnId === "name") {
      items.push({
        label: t("ctx.copyParent"),
        onClick: () => copyText(parentOf(row.path)),
      });
      items.push({
        label: t("ctx.openFolder"),
        disabled: !isTauri || row.exists === false,
        onClick: () => openPath(row.path),
      });
    }
    items.push({
      label: t("ctx.copyRow"),
      onClick: () => copyText(rowText(cols, row)),
    });
    if (!onPath && columnId !== "name") {
      items.push({ separator: true });
      items.push({
        label: t("ctx.copyParent"),
        onClick: () => copyText(parentOf(row.path)),
      });
      items.push({
        label: t("ctx.openFolder"),
        disabled: !isTauri || row.exists === false,
        onClick: () => openPath(row.path),
      });
    }
    items.push({ separator: true });
    items.push({
      label: row.is_ignored ? t("ctx.unignore") : t("ctx.markIgnored"),
      onClick: () => setIgnored(row.path, !row.is_ignored).then(opts?.onChanged),
    });

    if (opts?.labels) {
      items.push(
        { separator: true },
        {
          label: t("ctx.markApp"),
          onClick: () => setUserLabel(row.path, "app").then(opts?.onChanged),
        },
        {
          label: t("ctx.markGame"),
          onClick: () => setUserLabel(row.path, "game").then(opts?.onChanged),
        },
        {
          label: t("ctx.markCache"),
          onClick: () => setUserLabel(row.path, "cache").then(opts?.onChanged),
        },
        {
          label: t("ctx.markSave"),
          onClick: () =>
            setUserLabel(row.path, "save_data").then(opts?.onChanged),
        },
      );
    }

    if (opts?.placeholders) {
      // Future management actions - visible but disabled in v0.1.
      items.push(
        { separator: true },
        { label: t("act.cleanGreen") + " · v0.3", disabled: true },
        { label: t("act.renameDeleteTest") + " · v0.3", disabled: true },
        { label: t("act.backupSaves") + " · v0.3", disabled: true },
        { label: t("act.restore") + " · v0.4", disabled: true },
      );
    }
    return items;
  };
}

export function folderColumns(t: TFunction): ColDef<FolderEntry>[] {
  return [
    {
      id: "name",
      title: t("table.name"),
      width: 180,
      required: true,
      value: (r) => r.name,
      render: (r) =>
        r.exists === false ? (
          <span className="stale" title={t("state.pathMissing")}>
            {r.name} · {t("state.pathMissing")}
          </span>
        ) : (
          r.name
        ),
    },
    {
      id: "path",
      title: t("table.path"),
      width: 420,
      required: true,
      value: (r) => r.path,
      render: (r) => <span className="path">{r.path}</span>,
    },
    {
      id: "size",
      title: t("table.size"),
      width: 110,
      num: true,
      required: true,
      value: (r) => fmtBytes(r.size_bytes),
      render: (r) => <span className="mono">{fmtBytes(r.size_bytes)}</span>,
    },
    {
      id: "modified",
      title: t("table.modified"),
      width: 150,
      value: (r) => fmtDate(r.modified_at),
      render: (r) => <span className="muted">{fmtDate(r.modified_at)}</span>,
    },
    {
      id: "files",
      title: t("table.files"),
      width: 80,
      num: true,
      defaultVisible: false,
      value: (r) => String(r.file_count),
    },
    {
      id: "folders",
      title: t("table.folders"),
      width: 80,
      num: true,
      defaultVisible: false,
      value: (r) => String(r.folder_count),
    },
    {
      id: "type",
      title: t("table.type"),
      width: 150,
      value: (r) => r.detected_type,
      render: (r) => <span className="muted">{r.detected_type}</span>,
    },
    {
      id: "owner",
      title: t("table.ownerApp"),
      width: 180,
      value: (r) => r.owner_app ?? "-",
      render: (r) => r.owner_app ?? <span className="muted">-</span>,
    },
    {
      id: "confidence",
      title: t("table.confidence"),
      width: 100,
      num: true,
      defaultVisible: false,
      value: (r) => `${r.confidence}%`,
    },
    {
      id: "risk",
      title: t("table.risk"),
      width: 90,
      required: true,
      stickyRight: true,
      value: (r) => r.risk.toUpperCase(),
      render: (r) => <RiskBadge risk={r.risk} />,
    },
  ];
}

export function fileColumns(t: TFunction): ColDef<FileEntry>[] {
  return [
    {
      id: "name",
      title: t("table.name"),
      width: 200,
      required: true,
      value: (r) => r.name,
      render: (r) =>
        r.exists === false ? (
          <span className="stale" title={t("state.pathMissing")}>
            {r.name} · {t("state.pathMissing")}
          </span>
        ) : (
          r.name
        ),
    },
    {
      id: "path",
      title: t("table.path"),
      width: 420,
      required: true,
      value: (r) => r.path,
      render: (r) => <span className="path">{r.path}</span>,
    },
    {
      id: "size",
      title: t("table.size"),
      width: 110,
      num: true,
      required: true,
      value: (r) => fmtBytes(r.size_bytes),
      render: (r) => <span className="mono">{fmtBytes(r.size_bytes)}</span>,
    },
    {
      id: "modified",
      title: t("table.modified"),
      width: 150,
      value: (r) => fmtDate(r.modified_at),
      render: (r) => <span className="muted">{fmtDate(r.modified_at)}</span>,
    },
  ];
}

export function fileContextMenu(
  t: TFunction,
  cols: ColDef<FileEntry>[],
): (row: FileEntry, columnId: string | null) => CtxItem[] {
  return (row, columnId) => {
    const clickedCol = columnId
      ? cols.find((c) => c.id === columnId)
      : undefined;
    const cellValue = clickedCol?.value ? clickedCol.value(row) : null;
    const items: CtxItem[] = [];
    if (cellValue && columnId !== "path") {
      items.push({
        label: t("ctx.copyCell"),
        onClick: () => copyText(cellValue),
      });
    }
    items.push(
      { label: t("ctx.copyName"), onClick: () => copyText(row.name) },
      { label: t("ctx.copyPath"), onClick: () => copyText(row.path) },
      {
        label: t("ctx.copyParent"),
        onClick: () => copyText(parentOf(row.path)),
      },
      {
        label: t("ctx.copyRow"),
        onClick: () => copyText(rowText(cols, row)),
      },
      { separator: true },
      {
        label: t("ctx.openFolder"),
        disabled: !isTauri || row.exists === false,
        onClick: () => openPath(parentOf(row.path)),
      },
    );
    return items;
  };
}

export function appColumns(t: TFunction): ColDef<InstalledApp>[] {
  return [
    {
      id: "name",
      title: t("table.name"),
      width: 180,
      required: true,
      value: (r) => r.name,
    },
    {
      id: "publisher",
      title: t("table.publisher"),
      width: 170,
      value: (r) => r.publisher ?? "-",
      render: (r) => r.publisher ?? <span className="muted">-</span>,
    },
    {
      id: "version",
      title: t("table.version"),
      width: 90,
      value: (r) => r.version ?? "-",
    },
    {
      id: "size",
      title: t("table.estimatedSize"),
      width: 110,
      num: true,
      value: (r) =>
        r.estimated_size_bytes ? fmtBytes(r.estimated_size_bytes) : "-",
      render: (r) =>
        r.estimated_size_bytes ? (
          <span className="mono">{fmtBytes(r.estimated_size_bytes)}</span>
        ) : (
          <span className="muted">-</span>
        ),
    },
    {
      id: "location",
      title: t("table.installLocation"),
      width: 300,
      value: (r) => r.install_location ?? "-",
      render: (r) => <span className="path">{r.install_location ?? "-"}</span>,
    },
    {
      id: "uninstall",
      title: t("table.uninstallCmd"),
      width: 260,
      defaultVisible: false,
      value: (r) => r.uninstall_command ?? "-",
      render: (r) => <span className="path">{r.uninstall_command ?? "-"}</span>,
    },
    {
      id: "regkey",
      title: t("table.registryKey"),
      width: 300,
      defaultVisible: false,
      value: (r) => r.registry_key ?? "-",
      render: (r) => <span className="path">{r.registry_key ?? "-"}</span>,
    },
    {
      id: "installdate",
      title: t("table.installDate"),
      width: 100,
      defaultVisible: false,
      value: (r) => r.install_date ?? "-",
    },
  ];
}
