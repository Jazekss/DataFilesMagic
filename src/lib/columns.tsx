import { isValidElement } from "react";
import type { ColDef } from "../components/DataTable";
import type { CtxItem } from "../components/ContextMenu";
import type { FileEntry, FolderEntry, InstalledApp } from "../types";
import {
  fmtBytes,
  fmtDate,
  fmtDateFull,
  isTauri,
  markPortableApp,
  openInDirTree,
  openInFileManager,
  openPath,
  openRegistryKey,
  parentOf,
  setIgnored,
  setUserLabel,
  webSearch,
} from "./api";
import { appSearchUrl } from "./community";

/** "HKLM\SOFTWARE\X" -> "HKEY_LOCAL_MACHINE\SOFTWARE\X" (pastes into regedit). */
export function fullRegistryKey(key: string): string {
  const i = key.indexOf("\\");
  const hive = (i < 0 ? key : key.slice(0, i)).toUpperCase();
  const rest = i < 0 ? "" : key.slice(i);
  const map: Record<string, string> = {
    HKLM: "HKEY_LOCAL_MACHINE",
    HKCU: "HKEY_CURRENT_USER",
    HKCR: "HKEY_CLASSES_ROOT",
    HKU: "HKEY_USERS",
  };
  return (map[hive] ?? hive) + rest;
}
import { RiskBadge } from "../components/RiskBadge";
import { folderActionItems } from "../components/FolderActions";
import type { TFunction } from "./types";

/** Flattens a ReactNode into plain text (for copy-details). */
export function detailLine(v: unknown): string {
  if (v == null) return "-";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (isValidElement(v)) {
    const c = (v.props as { children?: unknown })?.children;
    if (Array.isArray(c)) return c.map(detailLine).join("");
    return detailLine(c);
  }
  return String(v);
}

export function copyText(text: string) {
  // Fallback for webviews where the async Clipboard API is missing or
  // rejects (no focus / permissions): a hidden textarea + execCommand.
  const legacy = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    } catch {
      /* clipboard unavailable */
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(legacy);
  } else {
    legacy();
  }
}

/** Short zone tag for a path: which known data root it lives under. */
export function zoneTag(path: string): string {
  const p = path.toLowerCase().replace(/[\\/]+$/, "");
  if (p.includes("\\appdata\\locallow")) return "AppData\\LocalLow";
  if (p.includes("\\appdata\\roaming")) return "AppData\\Roaming";
  if (p.includes("\\appdata\\local")) return "AppData\\Local";
  if (p.includes("\\appdata")) return "AppData";
  if (p.includes("\\programdata")) return "ProgramData";
  if (p.includes("\\program files (x86)")) return "Program Files (x86)";
  if (p.includes("\\program files")) return "Program Files";
  if (p.includes("\\saved games")) return "Saved Games";
  if (p.includes("\\my games")) return "My Games";
  if (p.includes("\\documents") || p.includes("\\my documents"))
    return "Documents";
  if (p.includes("\\downloads")) return "Downloads";
  return "";
}

function rowText<T>(cols: ColDef<T>[], row: T): string {
  return cols.map((c) => (c.value ? c.value(row) : "")).join("\t");
}

/** Multi-line details block for the Copy-details context action. */
function detailText(row: Record<string, unknown>, t: TFunction): string {
  const f = (k: string) => (row[k] == null || row[k] === "" ? "-" : String(row[k]));
  const lines = [
    `${t("table.path")}: ${f("path")}`,
    `${t("table.name")}: ${f("name")}`,
    `${t("table.ownerApp")}: ${f("owner_app")}`,
    `${t("detail.source")}: ${f("owner_source")}`,
    `${t("table.type")}: ${f("detected_type")}`,
    `${t("table.confidence")}: ${f("confidence")}%`,
    `${t("table.size")}: ${fmtBytes(Number(row.size_bytes ?? 0))}`,
    `${t("table.files")}: ${f("file_count")}`,
    `${t("table.folders")}: ${f("folder_count")}`,
    `${t("table.modified")}: ${fmtDate(Number(row.modified_at ?? 0))}`,
    `${t("table.risk")}: ${f("risk")}`,
    `${t("detail.exists")}: ${row.exists === false ? t("detail.no") : t("detail.yes")}`,
    `${t("detail.lastVerified")}: ${fmtDate(Number(row.last_verified_at ?? 0))}`,
  ];
  if (row.note) lines.push(`${t("detail.note")}: ${String(row.note)}`);
  return lines.join("\n");
}

/** Standard right-click menu for rows that represent a filesystem path. */
export function pathContextMenu<T extends { path: string; name: string; is_ignored?: boolean; exists?: boolean }>(
  t: TFunction,
  cols: ColDef<T>[],
  opts?: {
    labels?: boolean;
    placeholders?: boolean;
    /** Show "Mark as portable app" for unowned folders. */
    portable?: boolean;
    /** Opens the "Add game/app" dialog prefilled for this folder. */
    register?: (row: T) => void;
    onChanged?: () => void;
    /** Opens the details modal for the row. */
    info?: (row: T) => void;
    /** Opens the TreeSize-style folder browser for the row. */
    browse?: (row: T) => void;
    /** Uninstall + leftovers dialog (games / portable entries). */
    uninstall?: (row: T) => void;
  },
): (row: T, columnId: string | null) => CtxItem[] {
  return (row, columnId) => {
    const clickedCol = columnId
      ? cols.find((c) => c.id === columnId)
      : undefined;
    const cellValue = clickedCol?.value ? clickedCol.value(row) : null;
    const onPath = columnId === "path";

    const items: CtxItem[] = [];

    if (opts?.info) {
      items.push({ label: t("ctx.info"), onClick: () => opts.info!(row) });
    }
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
      items.push({
        label: t("ctx.openInTree"),
        disabled: row.exists === false,
        onClick: () => openInDirTree(row.path),
      });
      items.push({
        label: t("ctx.openInFiles"),
        disabled: row.exists === false,
        onClick: () => openInFileManager(row.path),
      });
      if (opts?.browse) {
        items.push({
          label: t("ctx.browse"),
          disabled: !isTauri || row.exists === false,
          onClick: () => opts.browse!(row),
        });
      }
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
      items.push({
        label: t("ctx.openInTree"),
        disabled: row.exists === false,
        onClick: () => openInDirTree(row.path),
      });
      items.push({
        label: t("ctx.openInFiles"),
        disabled: row.exists === false,
        onClick: () => openInFileManager(row.path),
      });
    }
    items.push({ separator: true });
    items.push({
      label: t("ctx.copyDetails"),
      onClick: () => copyText(detailText(row as unknown as Record<string, unknown>, t)),
    });
    items.push({
      label: row.is_ignored ? t("ctx.unignore") : t("ctx.markIgnored"),
      onClick: () => setIgnored(row.path, !row.is_ignored).then(opts?.onChanged),
    });

    // Register the folder as a portable app/game root so future scans
    // attribute its data folders to it. `register` opens the full add
    // dialog (with AppData/Documents fields); `portable` is the quick
    // one-click variant.
    if (
      opts?.register &&
      !(row as { risk?: string }).risk?.includes("red")
    ) {
      items.push({
        label: t("ctx.register"),
        onClick: () => opts.register!(row),
      });
    } else if (
      opts?.portable &&
      !(row as { owner_app?: string | null }).owner_app &&
      !(row as { risk?: string }).risk?.includes("red")
    ) {
      items.push({
        label: t("ctx.markPortable"),
        onClick: () =>
          markPortableApp(row.path, row.name).then(opts?.onChanged),
      });
    }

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

    // Folder rows (scan results): manual owner, web search, move/restore.
    if ("folder_count" in row && "risk" in row) {
      items.push(...folderActionItems(t, row as unknown as FolderEntry, opts?.onChanged));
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
    if (opts?.uninstall) {
      items.push(
        { separator: true },
        { label: t("ctx.uninstallClean"), onClick: () => opts.uninstall!(row) },
      );
    }
    return items;
  };
}

/**
 * Why a folder got its status - the column shows a small badge.
 * Owner present means the entry belongs to something installed, so it is
 * never a "leftover" - leftovers are ownerless lookalikes only.
 */
export function entryStatus(r: FolderEntry): string {
  if (r.note?.startsWith("private")) return "private";
  if (r.risk === "red") return "protected";
  if (r.is_ignored) return "ignored";
  if (r.detected_type === "tool_data") return "tool_data";
  if (r.detected_type === "user_data") return "user_data";
  const dt = r.detected_type;
  const src = r.owner_source ?? "";
  if (r.owner_app) {
    if (dt.includes("save") || dt === "renpy_saves") return "save_data";
    if (dt === "portable_game") return "portable_game";
    if (dt === "portable_app" || src === "portable") return "portable_app";
    if (
      dt.includes("game") ||
      ["steam", "unity", "unreal"].includes(src) ||
      dt.includes("renpy")
    )
      return "active_game_data";
    return "active_app_data";
  }
  if (r.risk === "green") return "cache";
  return "unknown";
}

/** Leftover categories - only for folders with no owner at all. */
export function leftoverKind(r: FolderEntry): string {
  const dt = r.detected_type;
  if (dt.includes("game") || dt.includes("save") || dt.includes("renpy"))
    return "old_game_data";
  if (r.risk === "green") return "orphan_cache";
  if (dt === "app_data" || dt === "portable_app") return "removed_app";
  return "review";
}

/** Status column - hidden by default, shown via opts.show. */
function statusColumn(t: TFunction): ColDef<FolderEntry> {
  return {
    id: "status",
    title: t("table.status"),
    width: 130,
    defaultVisible: false,
    value: (r) => t(`status.${entryStatus(r)}`),
    render: (r) => {
      const s = entryStatus(r);
      return <span className={`status-badge st-${s}`}>{t(`status.${s}`)}</span>;
    },
  };
}

export interface FolderColumnOpts {
  /** Column ids hidden by default for this table. */
  hide?: string[];
  /** Column ids shown by default (overrides defaultVisible). */
  show?: string[];
  /** Leftover table variant: Type column shows leftover categories. */
  leftover?: boolean;
}

export function folderColumns(
  t: TFunction,
  opts?: FolderColumnOpts,
): ColDef<FolderEntry>[] {
  const cols: ColDef<FolderEntry>[] = [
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
          <>
            {r.is_link && (
              <span className="link-badge" title={t("badge.linked")}>⇢ </span>
            )}
            {r.name}
            {r.is_new && <span className="badge-new">{t("badge.new")}</span>}
            {r.is_hidden && (
              <span className="badge-soft badge-hidden" title={t("badge.hiddenHint")}>
                {t("badge.hidden")}
              </span>
            )}
            {(r.owner_source === "portable" ||
              r.detected_type.startsWith("portable")) && (
              <span className="badge-soft">{t("badge.portable")}</span>
            )}
          </>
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
      sortValue: (r) => r.size_bytes,
      value: (r) => fmtBytes(r.size_bytes),
      render: (r) => <span className="mono">{fmtBytes(r.size_bytes)}</span>,
    },
    {
      id: "modified",
      title: t("table.modified"),
      width: 150,
      sortValue: (r) => r.modified_at,
      value: (r) => fmtDate(r.modified_at),
      render: (r) => (
        <span className="muted" title={fmtDateFull(r.modified_at)}>
          {fmtDate(r.modified_at)}
        </span>
      ),
    },
    {
      id: "files",
      title: t("table.files"),
      width: 80,
      num: true,
      sortValue: (r) => r.file_count,
      defaultVisible: false,
      value: (r) => String(r.file_count),
    },
    {
      id: "folders",
      title: t("table.folders"),
      width: 80,
      num: true,
      sortValue: (r) => r.folder_count,
      defaultVisible: false,
      value: (r) => String(r.folder_count),
    },
    {
      id: "type",
      title: t("table.type"),
      width: 150,
      value: (r) =>
        opts?.leftover ? t(`leftover.${leftoverKind(r)}`) : r.detected_type,
      render: (r) =>
        opts?.leftover ? (
          <span className="muted">{t(`leftover.${leftoverKind(r)}`)}</span>
        ) : (
          <span className="muted">{r.detected_type}</span>
        ),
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
      sortValue: (r) => r.confidence,
      defaultVisible: false,
      value: (r) => `${r.confidence}%`,
    },
    statusColumn(t),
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
  // Per-table default visibility: caller may hide/show by column id.
  for (const c of cols) {
    if (opts?.hide?.includes(c.id)) c.defaultVisible = false;
    if (opts?.show?.includes(c.id)) c.defaultVisible = true;
  }
  return cols;
}

const PERSONAL_EXT = new Set([
  // video / audio
  "mp4", "mkv", "avi", "mov", "wmv", "webm", "m4v", "ts", "flv", "mpg", "mpeg", "3gp",
  "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma",
  // photos / design
  "jpg", "jpeg", "png", "heic", "raw", "cr2", "cr3", "nef", "arw", "dng", "tif", "tiff", "psd", "ai", "svg",
  // documents
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "txt", "epub",
  // archives / disk images the user put there
  "zip", "rar", "7z", "iso",
]);
/** Folders where a media/document file is still program or system data. */
const NON_PERSONAL_DIR =
  /\\(windows|program files( \(x86\))?|programdata|appdata|\$recycle\.bin|system volume information|steamapps|games|steamlibrary|epic games|riot games|gog galaxy|ubisoft|ea games|origin games|xboxgames|windowsapps)(\\|$)/i;
/**
 * A user's own file (video, photo, document, archive) outside system,
 * program and game folders: shown as "Personal" instead of a risk level -
 * it is neither junk nor something the app depends on.
 */
export function isPersonalFile(f: { name: string; path: string; risk?: string | null }): boolean {
  if (f.risk === "red") return false;
  const i = f.name.lastIndexOf(".");
  if (i <= 0 || !PERSONAL_EXT.has(f.name.slice(i + 1).toLowerCase())) return false;
  return !NON_PERSONAL_DIR.test(f.path);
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
          <>
            {r.name}
            {r.is_hidden && (
              <span className="badge-soft badge-hidden" title={t("badge.hiddenHint")}>
                {t("badge.hidden")}
              </span>
            )}
          </>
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
      sortValue: (r) => r.size_bytes,
      value: (r) => fmtBytes(r.size_bytes),
      render: (r) => <span className="mono">{fmtBytes(r.size_bytes)}</span>,
    },
    {
      id: "modified",
      title: t("table.modified"),
      width: 150,
      sortValue: (r) => r.modified_at,
      value: (r) => fmtDate(r.modified_at),
      render: (r) => (
        <span className="muted" title={fmtDateFull(r.modified_at)}>
          {fmtDate(r.modified_at)}
        </span>
      ),
    },
    {
      id: "owner",
      title: t("table.ownerApp"),
      width: 160,
      value: (r) => r.owner_app ?? "-",
      render: (r) => r.owner_app ?? <span className="muted">-</span>,
    },
    {
      id: "risk",
      title: t("table.risk"),
      width: 90,
      value: (r) => (isPersonalFile(r) ? "user" : (r.risk ?? "-")).toUpperCase(),
      render: (r) =>
        isPersonalFile(r) ? (
          <span title={t("risk.userHint")}>
            <RiskBadge risk="user" />
          </span>
        ) : r.risk ? (
          <RiskBadge risk={r.risk} />
        ) : (
          <span className="muted">-</span>
        ),
    },
  ];
}

/** Context menu for installed-app rows (no filesystem entry). */
export function appContextMenu(
  t: TFunction,
  cols: ColDef<InstalledApp>[],
  opts?: {
    info?: (row: InstalledApp) => void;
    uninstall?: (row: InstalledApp) => void;
  },
): (row: InstalledApp, columnId: string | null) => CtxItem[] {
  return (row, columnId) => {
    const clickedCol = columnId
      ? cols.find((c) => c.id === columnId)
      : undefined;
    const cellValue = clickedCol?.value ? clickedCol.value(row) : null;
    const items: CtxItem[] = [];
    if (opts?.info) {
      items.push({ label: t("ctx.info"), onClick: () => opts.info!(row) });
    }
    if (cellValue) {
      items.push({
        label: t("ctx.copyCell"),
        onClick: () => copyText(cellValue),
      });
    }
    items.push(
      { label: t("ctx.copyName"), onClick: () => copyText(row.name) },
      {
        label: t("ctx.copyRow"),
        onClick: () => copyText(rowText(cols, row)),
      },
    );
    if (row.install_location) {
      items.push(
        { separator: true },
        {
          label: t("ctx.openFolder"),
          disabled: !isTauri,
          onClick: () => openPath(row.install_location!),
        },
        {
          label: t("ctx.copyPath"),
          onClick: () => copyText(row.install_location!),
        },
      );
    }
    if (opts?.uninstall && row.kind !== "store") {
      items.push(
        { separator: true },
        {
          label: t("ctx.uninstallClean"),
          onClick: () => opts.uninstall!(row),
        },
      );
    }
    if (row.uninstall_command) {
      items.push({
        label: t("ctx.copyUninstall"),
        onClick: () => copyText(row.uninstall_command!),
      });
    }
    if (row.registry_key) {
      items.push(
        { separator: true },
        {
          label: t("ctx.openRegistry"),
          disabled: !isTauri,
          onClick: () => void openRegistryKey(row.registry_key!),
        },
        {
          label: t("ctx.copyRegistry"),
          onClick: () => copyText(fullRegistryKey(row.registry_key!)),
        },
      );
    }
    items.push(
      { separator: true },
      {
        label: t("fa.searchOnline"),
        onClick: () => void webSearch(appSearchUrl(row.name, row.publisher), row.name),
      },
    );
    return items;
  };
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
      {
        label: t("ctx.openInTree"),
        disabled: row.exists === false,
        onClick: () => openInDirTree(parentOf(row.path)),
      },
      {
        label: t("ctx.openInFiles"),
        disabled: row.exists === false,
        onClick: () => openInFileManager(row.path),
      },
    );
    return items;
  };
}

export function appColumns(
  t: TFunction,
  opts?: { showKind?: boolean },
): ColDef<InstalledApp>[] {
  return [
    {
      id: "name",
      title: t("table.name"),
      width: 180,
      required: true,
      value: (r) => r.name,
      render: (r) => (
        <>
          {r.name}
          {r.is_new && <span className="badge-new">{t("badge.new")}</span>}
        </>
      ),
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
      sortValue: (r) => r.estimated_size_bytes ?? 0,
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
      render: (r) =>
        r.install_location ? (
          <span className="path">{r.install_location}</span>
        ) : (
          // Registry-only record: no filesystem location could be
          // derived - the tag tells the user what they are looking at.
          <span className="reg-tag" title={t("apps.regOnlyHover")}>
            {t("apps.regOnly")}
          </span>
        ),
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
    {
      id: "kind",
      title: t("table.kind"),
      width: 110,
      defaultVisible: opts?.showKind === true,
      value: (r) => (r.kind === "store" ? t("apps.kindStore") : t("apps.kindDesktop")),
      render: (r) =>
        r.kind === "store" ? (
          <span className="status-badge st-protected">{t("apps.kindStore")}</span>
        ) : (
          <span className="muted">{t("apps.kindDesktop")}</span>
        ),
    },
  ];
}
